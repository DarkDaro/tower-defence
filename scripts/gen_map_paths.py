#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Генератор маршрутов новых карт (DESIGN.md §8): лег-точки -> клетки пути.

Маршрут задаётся коленами (col,row); скрипт раскладывает прямые прогоны по
сетке 32x18, проверяет самопересечения (клетка посещена дважды = ошибка,
кроме стыка двух колен), печатает JS-массив для map_winter.js / map_necro.js
и итоговую длину/повороты — цифры для DESIGN.md.

Запуск: python3 scripts/gen_map_paths.py
"""
import sys

COLS, ROWS = 32, 18

WINTER_LEGS = [(0,16),(24,16),(24,13),(7,13),(7,10),(24,10),(24,7),(7,7),(7,4),(31,4),(31,1)]
NECRO_LEGS  = [(0,4),(0,1),(30,1),(30,15),(1,15),(1,9),(20,9),(20,13),(8,13),(8,10)]


def build(legs, name):
    cells = [legs[0]]
    for a, b in zip(legs, legs[1:]):
        dc = (b[0] > a[0]) - (b[0] < a[0])
        dr = (b[1] > a[1]) - (b[1] < a[1])
        if dc and dr:
            sys.exit("%s: колено %s->%s не ортогонально" % (name, a, b))
        c, r = a
        while (c, r) != b:
            c, r = c + dc, r + dr
            if not (0 <= c < COLS and 0 <= r < ROWS):
                sys.exit("%s: клетка (%d,%d) вне сетки" % (name, c, r))
            cells.append((c, r))
    visits = {}
    for cell in cells:
        visits[cell] = visits.get(cell, 0) + 1
    doubles = [c for c, n in visits.items() if n > 1]
    if doubles:
        sys.exit("%s: самопересечения: %s" % (name, doubles))
    turns = sum(1 for i in range(1, len(cells) - 1)
                if (cells[i][0]-cells[i-1][0], cells[i][1]-cells[i-1][1]) !=
                   (cells[i+1][0]-cells[i][0], cells[i+1][1]-cells[i][1]))
    js = "[\n        " + ",".join("[%d,%d]" % c for c in cells) + "\n    ]"
    print("%s: клеток %d, длина %d, поворотов %d | вход %s выход %s"
          % (name, len(cells), len(cells) - 1, turns, cells[0], cells[-1]))
    print(js)
    return cells


cells_w = build(WINTER_LEGS, "winter")
print()
cells_n = build(NECRO_LEGS, "necro")

# проверки DESIGN.md: врата не в одном углу, диапазоны длины
for name, cells, lo, hi in (("winter", cells_w, 105, 115), ("necro", cells_n, 120, 130)):
    L = len(cells) - 1
    if not (lo <= L <= hi):
        print("ВНИМАНИЕ: %s длина %d вне %d-%d" % (name, L, lo, hi))
if set(map(min, cells_w)) == set(map(min, cells_n)):
    print("ВНИМАНИЕ: входы совпали")
