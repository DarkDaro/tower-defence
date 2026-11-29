#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Зависания: дрожание и фризы кадра — перехват rAF-обёрткой, замер dt между кадрами.

Почему обёртка работает post-load: draw-цикл регистрирует колбэк через
requestAnimationFrame КАЖДЫЙ кадр — патч window.requestAnimationFrame после
загрузки перехватывает все следующие кадры, dt в логе = реальный межкадровый
интервал (зависший кадр даёт большой dt, ничего не «съедая»).

Что считаем фризом: dt > 1000мс в активной игре (x1..x3) — кадровая пауза,
заметная глазу. dt 250–1000мс — подозрительно (GC, тяжёлый кадр), считаем
предупреждением, не падением.

Подготовка (как у wave_run.py):
  1) в корне репо:  python3 -m http.server 8000
  2) agent-browser open http://localhost:8000
  3) python3 scripts/freeze_check.py [--seconds 20] [--speed 3]

Скрипт сам ставит волну на паузу в конце (в каком состоянии была — в отчёте).
"""
import argparse
import json
import re
import subprocess
import sys
import time

INJECT = """
(() => {
  const orig = window.requestAnimationFrame.bind(window);
  window.__fz = { dts: [], last: 0, patched: true };
  window.requestAnimationFrame = (fn) => orig((t) => {
    const f = window.__fz;
    if (f.last) f.dts.push(t - f.last);
    f.last = t;
    fn(t);
  });
  return 'patched';
})()
"""

RESET = "window.__fz.dts = []; window.__fz.last = 0; 'ok'"
READ = """
JSON.stringify((() => {
  const d = window.__fz.dts.slice();
  const st = __TD.state;
  d.sort((a,b) => a-b);
  const q = (p) => d.length ? Math.round(d[Math.min(d.length-1, Math.floor(p*d.length))]) : 0;
  return { n: d.length, max: d.length ? Math.round(d[d.length-1]) : 0,
           p50: q(0.5), p95: q(0.95), over250: d.filter(x => x > 250).length,
           over1000: d.filter(x => x > 1000).length,
           paused: st.paused, waveActive: st.waveActive, frames: st.frames };
})())
"""


def ev(js, timeout=30):
    r = subprocess.run(["agent-browser", "eval", js], capture_output=True, text=True, timeout=timeout)
    out = (r.stdout or "").strip()
    if r.returncode != 0:
        raise RuntimeError("eval упал: " + (r.stderr or out)[:300])
    return out


def ev_json(js, timeout=30):
    out = ev("JSON.stringify(" + js + ")", timeout).strip()
    if out.startswith('"'):  # agent-browser печатает строку как JSON-литерал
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
    ap.add_argument("--seconds", type=int, default=20, help="окно наблюдения, сек")
    ap.add_argument("--speed", type=int, default=3, help="игровая скорость x1..x3")
    args = ap.parse_args()

    print("патч rAF:", ev(INJECT))
    ev("__TD.setSpeed(%d)" % args.speed)
    ev("document.getElementById('start-wave-btn').click()")
    time.sleep(2)
    s = ev_json("__TD.state")
    if not s["waveActive"]:
        sys.exit("волна не стартовала — проверь страницу")
    print("волна активна, скорость x%d — наблюдаю %dс" % (args.speed, args.seconds))
    ev(RESET)
    time.sleep(args.seconds)
    d = ev_json(READ)

    print("кадров за окно: %d (~%d/с) | dt p50=%dмс p95=%dмс max=%dмс"
          % (d["n"], d["n"] // max(args.seconds, 1), d["p50"], d["p95"], d["max"]))
    print("dt>250мс: %d | dt>1000мс (фризы): %d" % (d["over250"], d["over1000"]))
    fail = False
    if d["n"] < args.seconds * 10:
        print("FAIL: кадров слишком мало — поток кадров задыхался или не шёл")
        fail = True
    if d["over1000"] > 0:
        print("FAIL: %d фриз(ов) > 1с — глаз видит остановку картинки" % d["over1000"])
        fail = True
    elif d["over250"] > 5:
        print("WARN: %d кадров дольше 250мс — ощущение дёрганья, смотреть профиль" % d["over250"])
    if not fail:
        print("ЗАВИСАНИЙ НЕТ")
    ev("document.getElementById('pause-btn').click()")
    print("игра поставлена на паузу")
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
