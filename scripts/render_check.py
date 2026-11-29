#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Целостность рендера: пустые/залитые/замёрзшие/мигающие кадры — сэмплирование буфера канвы.

Уроки из прошлых фиксов, которые здесь ловятся:
  - гвард буфера (RO-шторм стирал поле до отрисовки — моргание): пустые кадры
    подряд = сработало; один пустой среди живых — допустимая погрешность
    полу-кадра, два и более подряд — беда;
  - «чёрное поле навсегда» (исключение убило отрисовку): детектируется через
    mean-яркость ~0 и стоп анимации (сэмплы перестают различаться);
  - деградация в одноцветную заливку: уникальные цвета по мини-сэмплу.

Метод: канва уменьшается в мини-канвас 192×108 → PNG dataURL → PIL в питоне.
Кропается ЗОНА ПОЛЯ (буфер целиком — панели absolute поверх, но они в DOM,
не в канве), поэтому буфер чище страницы.

Подготовка (как у wave_run.py):
  1) в корне репо:  python3 -m http.server 8000
  2) agent-browser open http://localhost:8000
  3) python3 scripts/render_check.py [--samples 12] [--interval 0.7] [--speed 3]
"""
import argparse
import base64
import io
import json
import re
import subprocess
import sys
import time

from PIL import Image

VW, VH = 1792, 1008
MINI_W, MINI_H = 192, 108

SAMPLE_JS = """
JSON.stringify((() => {
  const c = document.getElementById('game-canvas');
  if (!c || !c.width) return { broken: 'нет канвы или ширина 0' };
  const t = document.createElement('canvas');
  t.width = %d; t.height = %d;
  const g = t.getContext('2d');
  g.drawImage(c, 0, 0, c.width, c.height, 0, 0, t.width, t.height);
  return { img: t.toDataURL('image/png'), w: c.width, h: c.height };
})())
""" % (MINI_W, MINI_H)


def ev(js, timeout=30):
    r = subprocess.run(["agent-browser", "eval", js], capture_output=True, text=True, timeout=timeout)
    out = (r.stdout or "").strip()
    if r.returncode != 0:
        raise RuntimeError("eval упал: " + (r.stderr or out)[:300])
    return out


def ev_json(js, timeout=30):
    # слои кавычек: js может сам содержать JSON.stringify + слой печати agent-browser —
    # снимаем слои, пока не доберёмся до dict/list (иначе json.loads строкового
    # литерала возвращает ту же строку)
    out = ev("JSON.stringify(" + js + ")", timeout).strip()
    for _ in range(4):
        try:
            v = json.loads(out)
        except ValueError:
            m = re.search(r"\{.*\}", out, re.S) or re.search(r"\[.*\]", out, re.S)
            if not m:
                raise RuntimeError("нет JSON: " + out[:300])
            v = json.loads(m.group(0))
        if isinstance(v, (dict, list)):
            return v
        out = v
    raise RuntimeError("ev_json: не добрались до dict/list: " + str(out)[:200])


def analyze(img):
    """Метрики одного сэмпла: доля не-белого, уникальные цвета, mean-яркость."""
    px = img.convert("RGB")
    colors = px.getcolors(maxcolors=1 << 16)
    uniq = len(colors) if colors else 65536
    g = img.convert("L")
    hist = g.histogram()
    total = sum(hist)
    nonwhite = 1 - hist[255] / total
    mean = sum(i * n for i, n in enumerate(hist)) / total
    return {"nonwhite": round(nonwhite, 4), "uniq": uniq, "mean": round(mean, 1)}


def diff(a, b):
    """Доля различающихся пикселей между двумя сэмплами (порог 12 уровней)."""
    pa = list(a.convert("L").getdata())
    pb = list(b.convert("L").getdata())
    d = sum(1 for x, y in zip(pa, pb) if abs(x - y) > 12)
    return d / len(pa)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", default="citadel", help="ключ карты из TD_MAPS (citadel/winter/necro)")
    ap.add_argument("--samples", type=int, default=12)
    ap.add_argument("--interval", type=float, default=0.7)
    ap.add_argument("--speed", type=int, default=3)
    args = ap.parse_args()

    ev("localStorage.setItem('td_map', %s); location.reload();" % json.dumps(args.map))
    time.sleep(2.5)
    ev("__TD.setSpeed(%d)" % args.speed)
    ev("document.getElementById('start-wave-btn').click()")
    time.sleep(2)
    s = ev_json("__TD.state")
    if not s["waveActive"]:
        sys.exit("волна не стартовала — проверь страницу")

    imgs, metas, bufinfo = [], [], None
    for i in range(args.samples):
        d = ev_json(SAMPLE_JS)
        if "broken" in d:
            print("FAIL: " + d["broken"])
            sys.exit(1)
        bufinfo = (d["w"], d["h"])
        img = Image.open(io.BytesIO(base64.b64decode(d["img"].split(",", 1)[1])))
        imgs.append(img)
        metas.append(analyze(img))
        time.sleep(args.interval)

    print("карта: %s | буфер: %dx%d | сэмплов: %d" % (args.map, bufinfo[0], bufinfo[1], len(imgs)))
    fail = False
    empty_run, max_empty_run = 0, 0
    for i, m in enumerate(metas):
        flag = ""
        if m["nonwhite"] < 0.01:
            empty_run += 1
            max_empty_run = max(max_empty_run, empty_run)
            flag = "  ПУСТОЙ КАРТ"
        else:
            empty_run = 0
        if m["uniq"] < 40:
            flag += "  ОДНОЦВЕТ (%d)" % m["uniq"]
        if m["mean"] < 2 or m["mean"] > 253:
            flag += "  ЗАЛИВКА (mean=%.1f)" % m["mean"]
        print("сэмпл %2d: не-белый %.3f | цветов %4d | mean %5.1f%s"
              % (i + 1, m["nonwhite"], m["uniq"], m["mean"], flag))
        if "ОДНОЦВЕТ" in flag or "ЗАЛИВКА" in flag:
            fail = True

    if max_empty_run >= 2:
        print("FAIL: %d пустых кадров подряд — поле стирается до отрисовки (гвард буфера)" % max_empty_run)
        fail = True
    diffs = [diff(imgs[i], imgs[i + 1]) for i in range(len(imgs) - 1)]
    still = sum(1 for d in diffs if d < 0.0005)
    print("попарные различия: среднее %.4f, замёрзших пар: %d из %d"
          % (sum(diffs) / len(diffs), still, len(diffs)))
    if still == len(diffs):
        print("FAIL: все сэмплы одинаковы — отрисовка замёрзла (сцена не меняется)")
        fail = True
    elif still > len(diffs) // 2:
        print("WARN: больше половины пар одинаковы — картинка дёргается или не анимируется")

    print("ИТОГ:", "РЕНДЕР ЛОМАЕТСЯ" if fail else "РЕНДЕР ЦЕЛ: поле живое, пустых серий нет")
    ev("document.getElementById('pause-btn').click()")
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
