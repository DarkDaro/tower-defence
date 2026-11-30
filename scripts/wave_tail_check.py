#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Хвост волн 25-30 (моды) на выбранной карте — техдолг №5 META.

Санбокс-протокол (не жадный: цель — проверить моды хвоста, не экономику):
казна 60000, авто-застройка 24 башен (все 8 типов ×3) 4 уровня на клетках
рядом с дорожкой (фильтр TD_MAPS.path), затем setWave(24) и 6 волн подряд
с замером жизней/убийств/золота. Провал на волне N = риск-точка баланса.

Запуск: python3 scripts/wave_tail_check.py [citadel|winter|necro]"""
import json, os, subprocess, sys, time

ROOT = "/home/z/my-project/repo-tower-defence"
PORT = 8088
URL = f"http://127.0.0.1:{PORT}/index.html"

BUILD_JS = """
JSON.stringify((() => {
  const mk = localStorage.getItem('td_map') || 'citadel';
  const path = TD_MAPS[mk].map.path;
  const pathSet = new Set(path.map(([x,y]) => x+','+y));
  const gate = path[path.length-1];
  const types = ['archer','cannon','ice','magic','poison','lightning','buffer','siege'];
  // кандидаты: off-road, соседние с дорожкой, дальше от врат — раньше по маршруту
  const cand = [];
  for (let r = 0; r < 19; r++) for (let c = 0; c < 32; c++) {
    if (pathSet.has(c+','+r)) continue;
    const near = pathSet.has((c+1)+','+r) || pathSet.has((c-1)+','+r) || pathSet.has(c+','+(r+1)) || pathSet.has(c+','+(r-1));
    if (near) cand.push([c, r, Math.abs(c-gate[0]) + Math.abs(r-gate[1])]);
  }
  cand.sort((a,b) => b[2] - a[2]);
  // 24 площадки: каждая 4-я из списка, чтобы растянуть оборону по маршруту
  const spots = cand.filter((_, i) => i % 4 === 0).slice(0, 24);
  const built = [], failed = {};
  spots.forEach(([c, r], i) => {
    const t = types[i % types.length];
    const res = __TD.build(c, r, t);
    if (res === 'ok' || res === true || res === undefined) {
      built.push([c, r, t]);
      for (let u = 0; u < 3; u++) __TD.up(c, r);
    } else { failed[res] = (failed[res]||0) + 1; }
  });
  return { built: built.length, failed: failed, tw: __TD.state.tw.length };
})())
"""

def ev(p, js, timeout=60):
    return p.evaluate(js)

def state(p):
    return json.loads(ev(p, "JSON.stringify(__TD.state)"))

def main():
    map_key = sys.argv[1] if len(sys.argv) > 1 else "citadel"
    from playwright.sync_api import sync_playwright
    server = subprocess.Popen([sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
                              cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    rows = []
    try:
        time.sleep(0.7)
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            p = b.new_context(viewport={"width": 1920, "height": 1080}).new_page()
            p.goto(URL); p.wait_for_timeout(1200)
            p.evaluate(f"localStorage.removeItem('td_save_{map_key}'); localStorage.setItem('td_map', '{map_key}'); location.reload();")
            p.wait_for_timeout(1500)
            ev(p, "__TD.setGold(60000)")
            info = json.loads(ev(p, BUILD_JS).strip().strip('"'))
            print(f"[{map_key}] башен построено: {info['built']} (в state: {info['tw']}), отказы: {info['failed']}")
            ev(p, "__TD.setWave(24); __TD.setSpeed(3)")
            for w in range(25, 31):
                s0 = state(p)
                if s0["gameOver"] or s0["lives"] <= 0:
                    print(f"волна {w}: игра кончена до старта"); break
                lives0, kills0 = s0["lives"], s0["kills"]
                ev(p, "document.getElementById('start-wave-btn').click()")
                t0, deadline = time.time(), time.time() + 300
                while time.time() < deadline:
                    time.sleep(2)
                    s = state(p)
                    if s["gameOver"] or s["victory"]: break
                    if not s["waveActive"] and s["queue"] == 0: break
                else:
                    print(f"волна {w}: ТАЙМАУТ 300с"); break
                s1 = state(p)
                rows.append({"wave": w, "dt": round(time.time()-t0), "lives_lost": lives0-s1["lives"],
                             "lives_left": s1["lives"], "killed": s1["kills"]-kills0,
                             "gold": s1["gold"], "game_over": s1["gameOver"], "victory": s1["victory"]})
                r = rows[-1]
                print(f"волна {r['wave']} | жизни -{r['lives_lost']} (осталось {r['lives_left']}) | убито {r['killed']} | {r['dt']}с"
                      + (" | ПОРАЖЕНИЕ" if r["game_over"] else "") + (" | ПОБЕДА" if r["victory"] else ""))
                if r["game_over"]: break
            b.close()
    finally:
        server.terminate()
    print("итог:", json.dumps(rows, ensure_ascii=False))

if __name__ == "__main__":
    sys.exit(main())
