#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Тултипы башен и способностей: регресс «умирал после первого наведения»
(mouseenter терял вынесенный в body тултип) + динамика спеллов.

Проверки:
  1) ×3 карты: два ховера подряд на кнопки башен — оба раза .show, текст не пуст;
     переход мыши между кнопками — висит ровно один .show;
  2) спеллы: текст frost/fire-rain при волне 0 и волне 4 — урон совпадает с
     формулами кастов (floor(dmg×(1+wave×0.08)), горение round(dot×(1+wave×0.06))).

Запуск: python3 scripts/tip_check.py"""
import json, os, subprocess, sys, time

ROOT = "/home/z/my-project/repo-tower-defence"
PORT = 8090
URL = f"http://127.0.0.1:{PORT}/index.html"
SPELLS = [("frost-btn", "s.dmg", "s.dmg * (1 + w * TD_BALANCE.spellDmgGrowth)"),
          ("fire-rain-btn", "s.dmg", "s.dmg * (1 + w * TD_BALANCE.spellDmgGrowth)")]

def main():
    ok = True
    from playwright.sync_api import sync_playwright
    server = subprocess.Popen([sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
                              cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.7)
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            for map_key in ("citadel", "winter", "necro"):
                p = b.new_context(viewport={"width": 1920, "height": 1080}).new_page()
                p.goto(URL); p.wait_for_timeout(1200)
                p.evaluate(f"localStorage.setItem('td_map', '{map_key}'); location.reload();")
                p.wait_for_timeout(1500)
                btns = p.query_selector_all(".tower-btn")
                for i, btn in enumerate(btns[:3]):
                    res = []
                    for rep in range(2):  # два ховера подряд — регресс «одноразового» тултипа
                        btn.hover(); p.wait_for_timeout(120)
                        res.append(p.evaluate("""(() => {
                          const tt = document.body.querySelector('.tower-tooltip.show');
                          return tt ? { show: true, text: tt.textContent.length,
                                        own: tt.dataset.type === document.querySelector('.tower-btn').dataset.type }
                                    : { show: false };
                        })()"""))
                        p.mouse.move(960, 400); p.wait_for_timeout(80)
                    for rep, r in enumerate(res):
                        if not r["show"] or r["text"] < 10:
                            print(f"[{map_key}] FAIL кнопка {i} ховер {rep+1}: тултип не показался ({r})")
                            ok = False
                # переход между двумя кнопками: ровно один .show
                btns[0].hover(); p.wait_for_timeout(100)
                btns[1].hover(); p.wait_for_timeout(100)
                n = p.evaluate("document.body.querySelectorAll('.tower-tooltip.show').length")
                if n != 1:
                    print(f"[{map_key}] FAIL переход между кнопками: .show = {n}, должно 1")
                    ok = False
                # спеллы: урон при волне 0 и волне 4 — по формулам кастов
                for wave in (0, 4):
                    if wave: p.evaluate("__TD.setWave(4)")
                    got = {}
                    for sid in ("frost-btn", "fire-rain-btn"):
                        el = p.query_selector("#" + sid)
                        el.hover(); p.wait_for_timeout(120)
                        got[sid] = p.evaluate("document.getElementById('spell-tip').textContent")
                        p.mouse.move(960, 400); p.wait_for_timeout(60)
                    expect = json.loads(p.evaluate("""JSON.stringify({
                      frost: 'Ледяной шторм — урон ' + Math.floor(TD_BALANCE.spells.frost.dmg * (1 + %d * TD_BALANCE.spellDmgGrowth)),
                      rain: 'Огненный дождь — урон ' + Math.floor(TD_BALANCE.spells.fireRain.dmg * (1 + %d * TD_BALANCE.spellDmgGrowth)) + ', горение ' + Math.round(TD_BALANCE.spells.fireRain.dot * (1 + %d * TD_BALANCE.spells.fireRain.dotGrowth)) + ' в течение ' + TD_BALANCE.spells.fireRain.dotDur + 'с'
                    })""" % (wave, wave, wave)))
                    for sid, key in (("frost-btn", "frost"), ("fire-rain-btn", "rain")):
                        if expect[key] not in got[sid]:
                            print(f"[{map_key}] FAIL {sid} волна {wave}: ждали «{expect[key]}», показано «{got[sid]}»")
                            ok = False
                p.close()
            b.close()
    finally:
        server.terminate()
    print("ТУЛТИПЫ ОК" if ok else "ЕСТЬ ПРОВАЛЫ")
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
