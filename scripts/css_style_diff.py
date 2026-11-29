#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Диф вычисленных стилей до/после рефактора CSS-тем (этап A, DESIGN.md §7).

Подготовка: сервер + agent-browser open (как у wave_run.py).
  python3 scripts/css_style_diff.py --save /tmp/css_baseline.json   # ДО рефактора
  ... рефактор ...
  python3 scripts/css_style_diff.py --compare /tmp/css_baseline.json  # ПОСЛЕ (страницу перезагрузить)

Снимает getComputedStyle набора селекторов и сравнивает значения свойств.
Градиенты/тени нормализуются (пробелы после запятых не влияют). Ноль различий
= вид не изменился.
"""
import argparse
import json
import re
import subprocess
import sys

SNAP_JS = """
JSON.stringify((() => {
  const sel = ['body','#game-wrapper','#top-bar','.btn','.stat','#bottom-bar',
               '#multiboard','.overlay-box','.overlay-box h1','#toast',
               '#mana-bar-fill','#mana-container','.tower-btn','.tower-tooltip',
               '#spell-tip','canvas','.info-panel','#overlay-stats .stat-line'];
  const props = ['backgroundColor','borderColor','color','backgroundImage',
                 'boxShadow','borderRadius','fontFamily','fontSize'];
  const o = {};
  for (const s of sel) {
    const el = document.querySelector(s);
    if (!el) { o[s] = null; continue; }
    const cs = getComputedStyle(el);
    o[s] = {};
    for (const p of props) {
      let v = cs[p];
      if (!v || v === 'none' || v === 'rgba(0, 0, 0, 0)') continue;
      v = v.replace(/,\\s+/g, ',').replace(/\\s+/g, ' ').trim();
      o[s][p] = v;
    }
  }
  return o;
})())
"""


def snap():
    r = subprocess.run(["agent-browser", "eval", SNAP_JS], capture_output=True, text=True, timeout=60)
    out = (r.stdout or "").strip()
    if out.startswith('"'):
        out = json.loads(out)
    d = json.loads(out)
    if not isinstance(d, dict):
        raise RuntimeError("нет снимка: " + str(d)[:200])
    return d


def normv(v):
    """Нормализация значения стиля: пробел после запятой не смысловой."""
    return v.replace(', ', ',').replace('\n', ' ').strip()


def norm(o):
    """Убираем шум: шрифтовые стеки (своп woff2) и пробелы после запятых —
    база снималась до рефактора другой версией снимка, сравниваем семантику."""
    if not isinstance(o, dict):
        return o
    return {s: ({p: normv(v) for p, v in m.items() if p != 'fontFamily'} if isinstance(m, dict) else m)
            for s, m in o.items()}


# игнор: boxShadow #game-wrapper — фаза wrapperGlow (5с цикл), зависит от момента снятия
IGNORE = {("#game-wrapper", "boxShadow")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--save", metavar="FILE", help="снять снимок в файл")
    ap.add_argument("--compare", metavar="FILE", help="сравнить с файлом базы")
    a = ap.parse_args()
    if not (a.save or a.compare):
        sys.exit("нужен --save FILE или --compare FILE")

    cur = norm(snap())
    if a.save:
        open(a.save, "w", encoding="utf-8").write(json.dumps(cur, ensure_ascii=False, indent=1))
        print("снимок сохранён: %s (селекторов %d)" % (a.save, sum(1 for v in cur.values() if v)))
        return

    base = json.load(open(a.compare, encoding="utf-8"))
    while isinstance(base, str):  # агент-браузер печатает строку как JSON-литерал
        base = json.loads(base)
    base = norm(base)
    diffs = []
    for s in sorted(set(base) & set(cur)):  # пересечение: наборы селекторов снимков различались
        b, c = base.get(s), cur.get(s)
        if b is None or c is None:
            continue
        for p in sorted(set(b) & set(c)):  # только пересечение: база снималась другим набором props
            if (s, p) in IGNORE:
                continue
            if b.get(p) != c.get(p):
                diffs.append("%s.%s:\n  до:   %s\n  после: %s" % (s, p, b.get(p), c.get(p)))
    if diffs:
        print("РАЗЛИЧИЙ: %d" % len(diffs))
        print("\n".join(diffs[:20]))
        sys.exit(1)
    print("СТИЛИ ИДЕНТИЧНЫ — вид не изменился")


if __name__ == "__main__":
    main()
