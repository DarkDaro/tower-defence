#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Проверка раскладки «Цитадели Орды» на основных экранах.

Ловит баги масштабирования и скроллов, которые не видны в одном окне:
  - страница не даёт горизонтальный/вертикальный скролл (overflow:hidden не прячет);
  - десктоп: поле между панелями и левее мультиборда, канва не вылезает;
  - портрет-поток: панели и поле не наезжают друг на друга;
  - иммерсив (ландшафт/планшет): канва покрывает клип, зум-кнопки над нижней панелью;
  - буфер канвы достаточно чёток (dpr с капом) и не превышает bufferCap;
  - меню паузы доступно целиком (оверлей скроллится, если бокс выше экрана);
  - ноль ошибок JS.

Запуск: python3 scripts/layout_check.py [порт]  (сервер поднимается сам).
Выход: 0 — зелёная, 1 — есть FAIL.
"""
import os
import socket
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8131
URL = f"http://127.0.0.1:{PORT}/index.html"

# (имя, ширина, высота, dpr, тач, is_mobile, ожидаемый режим)
CASES = [
    ("desktop-1920x1080", 1920, 1080, 1, False, False, "desktop"),
    ("desktop-1366x768", 1366, 768, 1, False, False, "desktop"),
    ("desktop-1280x720", 1280, 720, 1, False, False, "desktop"),
    ("desktop-1024x768", 1024, 768, 1, False, False, "desktop"),
    ("desktop-360x740", 360, 740, 1, False, False, "portrait-flow"),
    ("mobile-360x640", 360, 640, 2, True, True, "portrait-flow"),
    ("mobile-390x844", 390, 844, 3, True, True, "portrait-flow"),
    ("mobile-405x900", 405, 900, 2.5, True, True, "portrait-flow"),
    ("mobile-915x412", 915, 412, 2.5, True, True, "immersive"),
    ("mobile-932x430", 932, 430, 2.5, True, True, "immersive"),
    ("tablet-768x1024", 768, 1024, 2, True, True, "portrait-flow"),
    ("tablet-1024x768", 1024, 768, 2, True, True, "immersive"),
]

MEASURE = r"""
() => {
  const q = s => document.querySelector(s);
  const rect = el => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width),
             h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) };
  };
  const doc = document.scrollingElement || document.documentElement;
  const cv = q('#game-canvas');
  const zc = q('#zoom-controls');
  const cls = document.body.classList;
  return {
    vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
    mode: cls.contains('portrait-flow') ? 'portrait-flow' : (cls.contains('immersive') ? 'immersive' : 'desktop'),
    scrollW: doc.scrollWidth, scrollH: doc.scrollHeight,
    top: rect(q('#top-bar')), bottom: rect(q('#bottom-bar')), clip: rect(q('.canvas-clip')),
    canvas: rect(cv), multi: rect(q('#multiboard')),
    buf: cv ? [cv.width, cv.height] : null,
    zc: rect(zc), zcDisplay: zc ? getComputedStyle(zc).display : null,
    mapCount: document.querySelectorAll('#map-select .map-btn').length,
  };
}
"""

PAUSE = r"""
() => {
  const ov = document.querySelector('#pause-overlay');
  const box = ov.querySelector('.overlay-box');
  const b = box.getBoundingClientRect();
  const btn = document.querySelector('#pm-resume');
  btn.scrollIntoView({ block: 'center' });
  const bb = btn.getBoundingClientRect();
  return {
    box: { y: Math.round(b.y), h: Math.round(b.height), bottom: Math.round(b.bottom) },
    ovScrollH: ov.scrollHeight, ovClientH: ov.clientHeight, ovScrollW: ov.scrollWidth,
    btnVisible: bb.top >= 0 && bb.bottom <= innerHeight + 1,
  };
}
"""

def free_port(p):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", p))
            return True
        except OSError:
            return False

def wait_server(port, timeout=8.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False

def main():
    from playwright.sync_api import sync_playwright

    if not free_port(PORT):
        print(f"Порт {PORT} занят")
        return 1
    server = subprocess.Popen(
        [sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    failures = []
    try:
        if not wait_server(PORT):
            print("Сервер не поднялся")
            return 1
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for name, w, h, dpr, touch, mobile, want_mode in CASES:
                ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dpr,
                                          has_touch=touch, is_mobile=mobile)
                page = ctx.new_page()
                errors = []
                page.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
                page.on("console", lambda m, errors=errors: errors.append(
                    f"{m.text} [{m.location.get('url', '')}]") if m.type == "error" else None)
                page.goto(URL)
                page.wait_for_timeout(1300)
                m = page.evaluate(MEASURE)

                def fail(msg):
                    failures.append(f"{name}: {msg}")

                tag = name.split("-")[0]
                is_desktop = want_mode == "desktop"
                if m["mode"] != want_mode:
                    fail(f"режим {m['mode']}, ждали {want_mode}")
                if m["scrollW"] > w + 1:
                    fail(f"горизонтальный скролл страницы {m['scrollW']} > {w}")
                if m["scrollH"] > h + 1:
                    fail(f"вертикальный скролл страницы {m['scrollH']} > {h}")
                clip = m["clip"]
                if not clip:
                    fail("нет .canvas-clip")
                else:
                    if clip["x"] < -1 or clip["y"] < -1 or clip["right"] > w + 1 or clip["bottom"] > h + 1:
                        fail(f"клип поля за окном: {clip}")
                    if is_desktop:
                        if clip["y"] < m["top"]["bottom"] - 2:
                            fail(f"поле под верхней панелью: {clip['y']} < {m['top']['bottom']}")
                        if clip["bottom"] > m["bottom"]["y"] + 2:
                            fail(f"поле под нижней панелью: {clip['bottom']} > {m['bottom']['y']}")
                        if m["multi"] and m["multi"]["x"] < clip["right"] - 1:
                            fail(f"мультиборд накрывает поле: доска {m['multi']['x']} < поле {clip['right']}")
                    elif want_mode == "portrait-flow":
                        if clip["y"] < m["top"]["bottom"] - 1:
                            fail(f"поле наезжает на топ-панель: {clip['y']} < {m['top']['bottom']}")
                        if clip["bottom"] > m["bottom"]["y"] + 1:
                            fail(f"поле наезжает на нижнюю панель: {clip['bottom']} > {m['bottom']['y']}")
                    else:  # immersive: поле покрывает клип, зум-кнопки выше нижней панели
                        c = m["canvas"]
                        if c["w"] < clip["w"] - 1 or c["h"] < clip["h"] - 1:
                            fail(f"канва меньше клипа: {c['w']}x{c['h']} vs {clip['w']}x{clip['h']}")
                        if m["zcDisplay"] != "flex" or not m["zc"]:
                            fail("зум-кнопки не показаны")
                        elif m["zc"]["bottom"] > m["bottom"]["y"] + 1:
                            fail(f"зум-кнопки под нижней панелью: {m['zc']['bottom']} > {m['bottom']['y']}")
                if not is_desktop and clip:
                    # канва в зуме шире клипа (cover/панорама) — это норма; проверяем, что она его покрывает
                    c = m["canvas"]
                    if c["w"] < clip["w"] - 1 or c["h"] < clip["h"] - 1:
                        fail(f"канва не покрывает клип: {c['w']}x{c['h']} vs {clip['w']}x{clip['h']}")
                # иммерсив: ⌂ вписывает карту в видимую полосу между панелями, а не под них
                if want_mode == "immersive":
                    page.click("#zoom-fit")
                    page.wait_for_timeout(200)
                    f = page.evaluate(MEASURE)
                    c2 = f["canvas"]
                    if c2["y"] < f["top"]["bottom"] - 1 or c2["bottom"] > f["bottom"]["y"] + 1:
                        fail(f"⌂-fit прячет карту под панелями: поле {c2['y']}..{c2['bottom']}, видно {f['top']['bottom']}..{f['bottom']['y']}")
                    if c2["w"] > f["clip"]["w"] + 1 or c2["h"] > f["clip"]["h"] + 1:
                        fail(f"⌂-fit не вписал карту в клип: {c2['w']}x{c2['h']} vs {f['clip']['w']}x{f['clip']['h']}")
                # буфер канвы: чёткость по dpr с капом и предел 4K-памяти
                if m["buf"] and m["canvas"]:
                    cap = 2.5 if touch else 3
                    need = m["canvas"]["w"] * min(dpr, cap) * 0.97
                    if m["buf"][0] < need:
                        fail(f"буфер канвы мутный: {m['buf'][0]} < {need:.0f} (css {m['canvas']['w']}, dpr {dpr})")
                    if m["buf"][0] > 4200:
                        fail(f"буфер канвы выше предела: {m['buf'][0]} > 4200")
                # меню паузы: доступно целиком, оверлей скроллится при нехватке высоты
                page.evaluate("document.getElementById('pause-btn').click()")
                page.wait_for_timeout(250)
                p = page.evaluate(PAUSE)
                if m["mapCount"] != 3:
                    fail(f"кнопок карт {m['mapCount']}, ждали 3")
                if p["ovScrollH"] + 1 < p["ovClientH"] or p["ovScrollW"] > w + 1:
                    fail(f"меню паузы не влезает по ширине: scrollW {p['ovScrollW']} > {w}")
                if p["box"]["y"] < -1 or p["box"]["bottom"] > h + 1:
                    fail(f"меню паузы выше/ниже экрана: {p['box']['y']}..{p['box']['bottom']} при высоте {h}")
                if not p["btnVisible"]:
                    fail("кнопка «Продолжить» недоступна после прокрутки меню")
                if errors:
                    fail(f"ошибки JS: {errors[0][:160]}")
                print(f"{name:20} {m['mode']:13} clip {clip['w']}x{clip['h']} buf {m['buf'][0]}x{m['buf'][1]}")
                ctx.close()
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()

    if failures:
        print("РАСКЛАДКА КРАСНАЯ:")
        for f in failures:
            print("  FAIL:", f)
        return 1
    print("РАСКЛАДКА ЗЕЛЁНАЯ: основные экраны без скроллов/перекрытий, меню паузы доступно")
    return 0

if __name__ == "__main__":
    sys.exit(main())
