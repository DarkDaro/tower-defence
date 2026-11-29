#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Этап A системы тем: выемка хардкод-цветов css/style.css в CSS-переменные.

Автоматизация по DESIGN.md §7: каждый литерал цвета заменяется на var(--токен),
значение токена = прежний литерал, поэтому вид не меняется (проверка
computed-style до/после — scripts/css_style_diff.py).

Семантические имена токенов — из DESIGN.md §3; незнакомые цвета получают
автоимя --c-<hex>. rgba(0,0,0,*) не темируем (чёрные тени структурны).

Идемпотентно: повторный запуск правит только кэш-версию в index.html.
"""
import re
import sys

CSS = "css/style.css"
HTML = "index.html"
STAMP = "20261129a"

# семантические токены (hex без # -> имя): DESIGN.md §3
HEX_NAMES = {
    "0a0505": "bg", "1a0a0a": "bg-glow",
    "20120c": "wrapper-a", "150a08": "wrapper-b", "1a0c0a": "wrapper-c",
    "8b3a3a": "border-strong", "b85a5a": "border-mid", "ff5555": "accent",
    "ffcccc": "text-bright", "ffaaaa": "text-dim", "ffdddd": "text-soft",
    "4a2020": "bar-a", "2e1010": "bar-b",
    "3a2020": "panel-a", "241010": "panel-b", "1f1010": "panel-c",
    "7a3232": "btn-a", "4a1a1a": "btn-b", "b86060": "btn-border", "ffd9d9": "btn-text",
    "944242": "btn-hover-a", "5e2222": "btn-hover-b", "ff8686": "btn-hover-border",
    "6b3a3a": "btn-disabled-border",
    "321a1a": "tbtn-a", "5e3030": "tbtn-border",
    "5a2525": "tbtn-active-a", "3a1515": "tbtn-active-b",
    "ff7777": "tbtn-hover-border", "3e2020": "tbtn-hover-a", "2a1212": "tbtn-hover-b",
    "ffcf7a": "gold",
    "2244cc": "mana-a", "4488ff": "mana", "66aaff": "mana-b", "a58cff": "mana-icon",
    "ff8a5a": "slider-accent", "a08080": "hint",
    "ffd9a0": "title-a", "ff9a3c": "title-b", "d44a1a": "title-c",
    "ffb090": "cd", "c9c2b4": "icon-dim",
    "ff5a4a": "icon-red", "ff8a3c": "icon-fire", "8ecbff": "icon-blue",
    "1a0d0d": "scroll-track", "d9b8a8": "stat-line",
    "2d1f1f": "canvas-a", "0f0a0a": "canvas-b", "1e1a1a": "canvas-frame-bg",
    "ffffff": "white",
}
# rgb-триплеты внутри rgba(): префикс -> имя токена-триплета
RGB_NAMES = {
    "255,0,0": "glow-rgb", "255,60,20": "glow-peak-rgb",
    "255,50,50": "danger-rgb", "255,200,100": "warm-rgb",
    "255,100,100": "hover-glow-rgb", "255,150,150": "btn-light-rgb",
    "68,136,255": "mana-rgb", "100,170,255": "mana-light-rgb",
    "184,90,90": "border-mid-rgb", "255,220,180": "shine-rgb",
    "255,80,0": "title-glow-rgb",
    "20,10,10": "multiboard-rgb", "40,15,15": "toast-rgb", "14,6,6": "tip-rgb",
}

ROOT_BLOCK = """
/* ---------- ДИЗАЙН-ТОКЕНЫ (docs/DESIGN.md §3) ----------
   Вынесены из хардкода scripts/theme_extract.py; тема = переопределение
   этого блока через :root[data-theme="..."]. Вид по умолчанию не менялся. */
:root {
%(hex)s
%(rgb)s
}
"""


def extract(css):
    found = {m.group(1).lower() for m in re.finditer(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b", css)}
    unknown = sorted(h for h in found if h not in HEX_NAMES and len(h) == 6)
    for h in unknown:  # автоимя для незнакомых
        HEX_NAMES[h] = "c-" + h

    hex_defs, replaced = [], 0
    for h, name in sorted(HEX_NAMES.items(), key=lambda kv: kv[1]):
        hex_defs.append("    --%s: #%s;" % (name, h))
        css, n = re.subn(r"#%s\b" % h, "var(--%s)" % name, css, flags=re.IGNORECASE)
        replaced += n

    rgb_defs = []
    for rgb, name in sorted(RGB_NAMES.items()):
        rgb_defs.append("    --%s: %s;" % (name, rgb))
        for pre in ("rgba(%s," % rgb, "rgba(%s, " % rgb):
            css = css.replace(pre, "rgba(var(--%s)," % name)

    block = ROOT_BLOCK % {"hex": "\n".join(hex_defs), "rgb": "\n".join(rgb_defs)}
    anchor = "* { margin: 0; padding: 0; box-sizing: border-box; }"
    if anchor not in css:
        sys.exit("не найден якорь reset-строки")
    css = css.replace(anchor, block + "\n" + anchor, 1)
    print("токенов hex: %d, rgb: %d, заменено литералов: %d" % (len(hex_defs), len(rgb_defs), replaced))
    return css


def main():
    css = open(CSS, encoding="utf-8").read()
    if ":root {" in css:
        print("CSS уже вынесен — правлю только кэш-версию")
    else:
        css = extract(css)
        open(CSS, "w", encoding="utf-8").write(css)

    html = open(HTML, encoding="utf-8").read()
    html2 = re.sub(r'(href="css/style\.css\?v=)[0-9a-z]+"', lambda m: m.group(1) + STAMP + '"', html)
    if html2 == html:
        print("кэш-версия style.css уже %s" % STAMP)
    else:
        open(HTML, "w", encoding="utf-8").write(html2)
        print("бамп ?v= style.css -> %s" % STAMP)


if __name__ == "__main__":
    main()
