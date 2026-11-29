#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Падение потока: жив ли draw-цикл и копятся ли ошибки в консоли.

Урок чанка «страховка цикла»: try/catch внутри draw-цикла гасит исключение
отрисовки в console.error — кадры продолжаются, но сцена может не рисоваться.
Поэтому ловим обе беды:
  1) поток мёртв — __TD.frames не растут при активной игре (rAF умер, tab freeze);
  2) ошибки отрисовки — console.error/onerror после патча (ловим хвост try/catch).

Патчи ставятся ДО старта волны — ничего из окна наблюдения не пропустит.

Подготовка (как у wave_run.py):
  1) в корне репо:  python3 -m http.server 8000
  2) agent-browser open http://localhost:8000
  3) python3 scripts/flow_check.py [--phases 3] [--phase-seconds 4] [--speed 3]
"""
import argparse
import json
import re
import subprocess
import sys
import time

INJECT = """
(() => {
  window.__errs = [];
  const oe = console.error.bind(console);
  console.error = (...a) => { window.__errs.push('console.error: ' + String(a[0]).slice(0, 200)); oe(...a); };
  window.addEventListener('error', (e) => window.__errs.push('onerror: ' + String(e.message).slice(0, 200)));
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('rejection: ' + String(e.reason).slice(0, 200)));
  return 'patched';
})()
"""

SAMPLE = """
JSON.stringify((() => {
  const st = __TD.state;
  return { frames: st.frames, paused: st.paused, waveActive: st.waveActive,
           gameOver: st.gameOver, victory: st.victory, errs: window.__errs.length };
})())
"""

ERRS = "JSON.stringify(window.__errs)"


def ev(js, timeout=30):
    r = subprocess.run(["agent-browser", "eval", js], capture_output=True, text=True, timeout=timeout)
    out = (r.stdout or "").strip()
    if r.returncode != 0:
        raise RuntimeError("eval упал: " + (r.stderr or out)[:300])
    return out


def ev_json(js, timeout=30):
    out = ev("JSON.stringify(" + js + ")", timeout).strip()
    if out.startswith('"'):
        out = json.loads(out)
    try:
        return json.loads(out)
    except ValueError:
        m = re.search(r"\{.*\}", out, re.S)
        if not m:
            raise RuntimeError("нет JSON: " + out[:300])
        return json.loads(m.group(0))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--phases", type=int, default=3, help="фаз наблюдения")
    ap.add_argument("--phase-seconds", type=int, default=4, help="длина фазы, сек")
    ap.add_argument("--speed", type=int, default=3, help="игровая скорость x1..x3")
    args = ap.parse_args()

    print("патч console/onerror:", ev(INJECT))
    ev("__TD.setSpeed(%d)" % args.speed)
    ev("document.getElementById('start-wave-btn').click()")
    time.sleep(2)
    s = ev_json(SAMPLE)
    if s["gameOver"] or s["victory"]:
        sys.exit("игра уже закончилась — перезагрузи страницу для чистого замера")

    fail = False
    prev = s["frames"]
    for ph in range(1, args.phases + 1):
        time.sleep(args.phase_seconds)
        s = ev_json(SAMPLE)
        grew = s["frames"] - prev
        prev = s["frames"]
        per_s = grew // max(args.phase_seconds, 1)
        print("фаза %d/%d: +%d кадров (%d/с), ошибок в консоли: %d%s"
              % (ph, args.phases, grew, per_s, s["errs"],
                 " | ПАУЗА!" if s["paused"] else ""))
        if s["paused"]:
            print("FAIL: игра оказалась на паузе в середине наблюдения — замер недействителен")
            fail = True
            break
        if grew <= 0:
            print("FAIL: кадры не идут %dс при активной игре — draw-цикл мёртв" % args.phase_seconds)
            fail = True
        elif per_s < 10:
            print("FAIL: поток задыхается — %d кадров/с (ожидалось ~60)" % per_s)
            fail = True
        errs = ev_json("window.__errs")
        if errs:
            print("FAIL: ошибки в консоли за окно наблюдения:")
            for e in errs[:10]:
                print("  " + e)
            fail = True

    print("ИТОГ:", "ПОТОК ПАЛ" if fail else "ПОТОК ЖИВ, КОНСОЛЬ ЧИСТА")
    ev("document.getElementById('pause-btn').click()")
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
