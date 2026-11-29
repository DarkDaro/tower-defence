#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Бесконечные циклы и разъехавшееся состояние: шторм-сценарии с жёсткими таймаутами eval.

Логика ловли: вечный цикл проявляется двумя способами —
  (а) обработчик не вернулся (eval висит дольше таймаута — subprocess его рубит);
  (б) кадр завис (frames замерли — проверяется после каждого сценария).
Плюс инварианты состояния: NaN/Infinity в золото/жизни/часах, безудержный рост
массивов (утечка), сломанные бусты.

Сценарии: спавн-шторм 400 врагов, пауза/анпауз серией, апгрейд-шторм,
постройка всей линейки на золоте. Каждый шаг обязан ответить за 15с.

Подготовка (как у wave_run.py):
  1) в корне репо:  python3 -m http.server 8000
  2) agent-browser open http://localhost:8000
  3) python3 scripts/infinite_loop_check.py [--speed 3]
"""
import argparse
import json
import math
import re
import subprocess
import sys
import time

EV_TIMEOUT = 15  # сек: обычный eval обязан вернуться; дольше — вечный цикл в обработчике


def ev(js, timeout=EV_TIMEOUT):
    r = subprocess.run(["agent-browser", "eval", js], capture_output=True, text=True, timeout=timeout)
    out = (r.stdout or "").strip()
    if r.returncode != 0:
        raise RuntimeError("eval упал: " + (r.stderr or out)[:300])
    return out


def ev_json(js, timeout=EV_TIMEOUT):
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


def finite_invariants(s):
    """None — всё конечно; список проблем — иначе."""
    bad = []
    for k in ("gold", "lives", "clock"):
        v = s.get(k)
        if not isinstance(v, (int, float)) or not math.isfinite(v):
            bad.append("%s=%r не конечное число" % (k, v))
    if s["enemies"] > 3000:
        bad.append("enemies=%d — массив не сходит (утечка трупов)" % s["enemies"])
    if s["decals"] > 100:
        bad.append("decals=%d — кап пятен не работает" % s["decals"])
    return bad


def step(desc, js, timeout=EV_TIMEOUT):
    t0 = time.time()
    try:
        out = ev(js, timeout)
    except subprocess.TimeoutExpired:
        print("FAIL: «%s» не вернулся за %dс — вечный цикл в обработчике" % (desc, timeout))
        return False, None
    print("  %s — %.1fс: %s" % (desc, time.time() - t0, str(out)[:80]))
    return True, out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--speed", type=int, default=3, help="игровая скорость x1..x3")
    args = ap.parse_args()
    fail = False

    ev("__TD.setSpeed(%d)" % args.speed)

    print("сценарий 1: спавн-шторм 400 врагов на пустом поле")
    ev("__TD.setGold(999999)")
    ok, _ = step("spawn(400)", "__TD.spawn(400)")
    if not ok:
        fail = True
    ev("document.getElementById('start-wave-btn').click()")
    time.sleep(5)
    s = ev_json("__TD.state")
    for b in finite_invariants(s):
        print("FAIL: инвариант: " + b)
        fail = True
    frames0 = s["frames"]
    time.sleep(3)
    s2 = ev_json("__TD.state")
    if s2["frames"] <= frames0:
        print("FAIL: кадры замерли при живом шторме — вечный/застрявший цикл в кадре")
        fail = True
    print("  врагов на поле: %d, кадров за 3с: +%d" % (s["enemies"], s2["frames"] - frames0))

    print("сценарий 2: пауза/анпауз серией x15")
    for i in range(15):
        ok, _ = step("пауза №%d" % (i + 1), "document.getElementById('pause-btn').click(); 'ok'")
        if not ok:
            fail = True
            break
        ok, _ = step("анпауз №%d" % (i + 1), "document.getElementById('pause-btn').click(); 'ok'")
        if not ok:
            fail = True
            break
    s = ev_json("__TD.state")
    if s["paused"]:
        print("FAIL: после серии пауза/анпауз игра осталась на паузе (нечётный счёт)")
        fail = True
    frames0 = s["frames"]
    time.sleep(2)
    if ev_json("__TD.state")["frames"] <= frames0:
        print("FAIL: кадры не возобновились после серии пауз")
        fail = True

    print("сценарий 3: апгрейд-шторм и постройка всей линейки")
    ok, res = step("апгрейд без башен x3 (крайний случай)", "__TD.up(0,0); __TD.up(0,0); __TD.up(0,0)")
    if not ok:
        fail = True
    types = ["archer", "cannon", "frost", "warlock", "alchemist", "shaman", "drummer", "siege"]
    ok = True
    for t in types:
        ok2, res = step("build %s" % t, "__TD.build(30, %d, '%s')" % (types.index(t), t))
        if not ok2:
            fail = True
            ok = False
            break
        if res == "path":
            print("  (клетка (30,%d) на дороге — пропускаю)" % types.index(t))
    if ok:
        for c in range(8):
            ok2, res = step("up до упора (%d)" % c, "__TD.up(30,%d); __TD.up(30,%d); __TD.up(30,%d)" % (c, c, c))
            if not ok2:
                fail = True
                break
    s = ev_json("__TD.state")
    for b in finite_invariants(s):
        print("FAIL: инвариант: " + b)
        fail = True

    print("ИТОГ:", "ВЕЧНЫЙ ЦИКЛ/РАЗЪЕХАВШЕЕСЯ СОСТОЯНИЕ" if fail else "ЦИКЛОВ НЕ НАЙДЕНО, ИНВАРИАНТЫ ЦЕЛЫ")
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
