#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Этап B системы тем: литералы drawScene (js/game.js) -> TD_THEME.terrain (js/theme.js).

Автоматизация по DESIGN.md §7-«Поле»: каждый цвет поля в drawScene заменяется
на ссылку на токен темы; значения токенов = прежние литералы, поэтому отрисовка
пиксель-в-пиксель прежняя. Таблица REPL — единый источник для замен и для
генерации js/theme.js (цитадель = дефолтная тема).

Заменяем только в срезе drawScene (от 'function drawScene' до 'window.__TD') —
цвета вне отрисовки поля остаются хардкодом до отдельного решения.
Токены-триплеты ('r,g,b') используются внутри шаблонов rgba(${TH.x},...).

Идемпотентно: повторный запуск ничего не меняет.
"""
import sys

GAME = "js/game.js"
THEME = "js/theme.js"

# (старый литерал, токен, значение токена) — таблица из drawScene, DESIGN.md §4
HEX_REPL = [
    ("'#241813'", "checker0", "#241813"),
    ("'#1d120e'", "checker1", "#1d120e"),
    ("'#241610'", "treeTrunk", "#241610"),
    ("'#2a2416'", "bushStroke", "#2a2416"),
    ("'#2c2626'", "rock", "#2c2626"),
    ("'#3b3b41'", "grave", "#3b3b41"),
    ("'#161014'", "spike", "#161014"),
    ("'#8f867a'", "bone2", "#8f867a"),
    ("'#a89e8c'", "bone", "#a89e8c"),
    ("'#2a221c'", "boneEye", "#2a221c"),
    ("'#4a3018'", "torchPole", "#4a3018"),
    ("'#2e1c0c'", "torchPoleDark", "#2e1c0c"),
    ("'#5a4a3a'", "torchBowl", "#5a4a3a"),
    ("'#6a5a4a'", "torchBowl2", "#6a5a4a"),
    ("'#5a3a2a'", "road0", "#5a3a2a"),
    ("'#3a2218'", "road1", "#3a2218"),
    ("'#ff9966'", "roadLine", "#ff9966"),
    ("'#4a3a3a'", "gateStone0", "#4a3a3a"),
    ("'#5c4848'", "gateStone1", "#5c4848"),
    ("'#4a3434'", "spawnStone0", "#4a3434"),
    ("'#5f4343'", "spawnStone1", "#5f4343"),
]
RGBA_REPL = [  # полный литерал с альфой -> токен-строка
    ("'rgba(44,52,28,0.16)'", "moss"),
    ("'rgba(12,6,4,0.30)'", "patch"),
    ("'rgba(8,4,3,0.35)'", "crack"),
    ("'rgba(58,48,42,0.5)'", "pebble"),
    ("'rgba(30,38,22,0.9)'", "treeLeaves"),
    ("'rgba(34,38,22,0.85)'", "bushFill"),
    ("'rgba(15,10,8,0.6)'", "rockShade"),
    ("'rgba(46,58,30,0.35)'", "rockMoss"),
    ("'rgba(14,8,6,0.5)'", "graveHill"),
    ("'rgba(10,10,12,0.55)'", "graveShade"),
    ("'rgba(16,14,16,0.9)'", "graveLine"),
    ("'rgba(70,58,64,0.5)'", "spikeFace"),
    ("'rgba(20,12,8,0.55)'", "boneFill"),
    ("'rgba(255,240,180,0.95)'", "flameCore"),
    ("'rgba(255,150,40,0.85)'", "flameMid"),
    ("'rgba(255,80,0,0)'", "flameEdge"),
    ("'rgba(255,180,80,0.9)'", "spark"),
    ("'rgba(30,0,50,0)'", "gatePortalEdge"),
    ("'rgba(60,0,0,0)'", "spawnPortalEdge"),
]
TRIPLET_REPL = [  # префикс в шаблоне -> триплет-токен
    ("rgba(140,40,36,", "spikeRune"),
    ("rgba(58,10,10,", "blood"),
    ("rgba(38,6,6,", "bloodDark"),
    ("rgba(255,220,120,", "flameGlow"),
    ("rgba(120,20,160,", "gatePortal"),
    ("rgba(70,10,110,", "gatePortal2"),
    ("rgba(200,80,255,", "gateRing"),
    ("rgba(255,90,40,", "spawnPortal"),
    ("rgba(150,30,10,", "spawnPortal2"),
]

DRAW_HEAD = "function drawScene(now) {"
SLICE_END = "window.__TD"


def theme_js():
    lines = [
        "// ====================================================================",
        "// ТЕМЫ ПОЛЯ (docs/DESIGN.md §7) — токены, вынесенные из drawScene",
        "// scripts/theme_terrain_extract.py. Цитадель Орды = дефолт (эталон).",
        "// ====================================================================",
        "window.TD_THEME = {",
        "    terrain: {",
    ]
    for old, name, val in HEX_REPL:
        lines.append("        %s: '%s'," % (name, val))
    vals = {n: old[1:-1] for old, n in RGBA_REPL}
    for _, n in RGBA_REPL:
        lines.append("        %s: '%s'," % (n, vals[n]))
    tri = {"spikeRune": "140,40,36", "blood": "58,10,10", "bloodDark": "38,6,6",
           "flameGlow": "255,220,120", "gatePortal": "120,20,160", "gatePortal2": "70,10,110",
           "gateRing": "200,80,255", "spawnPortal": "255,90,40", "spawnPortal2": "150,30,10"}
    for n, v in tri.items():
        lines.append("        %s: '%s'," % (n, v))
    lines += ["    }", "};", ""]
    return "\n".join(lines)


def main():
    game = open(GAME, encoding="utf-8").read()
    if "TD_THEME.terrain" in game:
        print("drawScene уже темизирован — выходим")
        return
    start = game.index(DRAW_HEAD)
    end = game.index(SLICE_END, start)
    head, body, tail = game[:start], game[start:end], game[end:]

    total = 0
    for old, name, _ in HEX_REPL:
        n = body.count(old)
        if n == 0:
            sys.exit("литерал %s не найден в drawScene — таблица устарела" % old)
        body = body.replace(old, "TH.%s" % name)
        total += n
        print("  %-18s x%d" % (name, n))
    for old, name in RGBA_REPL:
        n = body.count(old)
        if n == 0:
            sys.exit("литерал %s не найден" % old)
        body = body.replace(old, "TH.%s" % name)
        total += n
    for pre, name in TRIPLET_REPL:
        n = body.count(pre)
        if n == 0:
            sys.exit("префикс %s не найден" % pre)
        body = body.replace(pre, "rgba(${TH.%s}," % name)
        total += n

    body = body.replace(DRAW_HEAD, DRAW_HEAD + "\n            const TH = TD_THEME.terrain;", 1)
    open(GAME, "w", encoding="utf-8").write(head + body + tail)
    open(THEME, "w", encoding="utf-8").write(theme_js())
    print("замен: %d; theme.js сгенерирован (%d токенов)" % (total, len(HEX_REPL) + len(RGBA_REPL) + len(TRIPLET_REPL)))


if __name__ == "__main__":
    main()
