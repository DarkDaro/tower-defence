    (function() {
        // техручки рендера/таймингов/клавиш — js/config.js (баланс — в balance.js)
        const CFG = window.TD_CONFIG;
        // ---------- ЗВУК: движок и пресеты живут в js/audio.js (TDAudio/TD_SOUND) ----------
        let volume = CFG.sound.defaultVolume;
        let soundEnabled = true; // состояние звука — для сейва и меток кнопки; движку сообщается через TDAudio.setEnabled
        function initAudio() { TDAudio.init(); }
        function audioInitOnce() { initAudio(); document.removeEventListener('pointerdown', audioInitOnce); document.removeEventListener('keydown', audioInitOnce); }
        document.addEventListener('pointerdown', audioInitOnce);
        document.addEventListener('keydown', audioInitOnce);
        // тонкие обёртки — чтобы не править ~20 точек вызова по всему файлу
        function playError()       { TDAudio.play('error'); }
        function playClick()       { TDAudio.play('click'); }
        function playShootThrottled(type) { TDAudio.playShot(type); }
        function playExplosion()   { TDAudio.play('explosion'); }
        function playLightning()   { TDAudio.play('lightning'); }
        function playFrost()       { TDAudio.play('frost'); }
        function playFire()        { TDAudio.play('fire'); }
        function playBuild()       { TDAudio.play('build'); }
        function playUpgrade()     { TDAudio.play('upgrade'); }
        function playSell()        { TDAudio.play('sell'); }
        function playWaveStart()   { TDAudio.play('waveStart'); }
        function playVictory()     { TDAudio.play('victory'); }
        function playDefeat()      { TDAudio.play('defeat'); }
        function playLeak()        { TDAudio.play('leak'); }
        function playBossSpawn()   { TDAudio.play('bossSpawn'); }
        function playFreeze()      { TDAudio.play('freeze'); }
        function playPoisonHit()   { TDAudio.play('poisonHit'); }

        let toastTimer = null;
        function showToast(msg) {
            const t = document.getElementById('toast');
            t.innerHTML = msg;
            t.classList.add('show');
            if (toastTimer) clearTimeout(toastTimer);
            toastTimer = setTimeout(() => t.classList.remove('show'), CFG.timing.toastMs);
        }

        // ---------- CANVAS ----------
        const canvas = document.getElementById('game-canvas');
        const ctx = canvas.getContext('2d');
        const VW = CFG.view.VW, VH = CFG.view.VH;  // логический размер поля
        const DPR = Math.min(CFG.view.dprCap, window.devicePixelRatio || 1); // плотность пикселей экрана
        canvas.width = VW * DPR; canvas.height = VH * DPR;     // физический буфер (чёткость)
        ctx.imageSmoothingQuality = 'high';
        const CELL = CFG.view.cell;
        const COLS = CFG.view.cols;
        const ROWS = CFG.view.rows;

        // ---------- КАРТА И ТЕМА (этап C, DESIGN.md §7) ----------
        // Реестр карт — window.TD_MAPS (js/map.js + map_*.js), тем — window.TD_THEMES
        // (js/theme.js). Выбор в localStorage 'td_map' (кнопки в меню паузы),
        // вступает при перезагрузке страницы: карта и тема собираются один раз здесь.
        // Сборка = ?v= в собственном <script src> (бейдж в меню паузы + консоль);
        // если браузер отдаёт закэшированный index.html со старой ссылкой, бейдж
        // сразу показывает, что код устарел, — не надо гадать про кэш
        const BUILD = ((document.currentScript && document.currentScript.src.match(/v=([^&?]+)/)) || [null, 'dev'])[1];
        console.log('Цитадель Орды — сборка', BUILD);
        const MAP_LIST = window.TD_MAPS;
        if (!MAP_LIST || !MAP_LIST.citadel) throw new Error('TD_MAPS не загружен: проверь js/map.js и порядок скриптов в index.html');
        let MAP_KEY = 'citadel';
        const savedMap = localStorage.getItem('td_map');
        if (savedMap && MAP_LIST[savedMap]) MAP_KEY = savedMap;
        const TD_MAP = MAP_LIST[MAP_KEY].map;
        const TD_THEME = window.TD_THEMES ? (window.TD_THEMES[MAP_KEY] || window.TD_THEMES.citadel) : null;
        if (!TD_THEME || !TD_THEME.terrain) throw new Error('TD_THEMES не загружен: проверь js/theme.js и порядок скриптов в index.html');
        document.documentElement.dataset.theme = TD_THEME.ui || 'citadel';

        // ---------- ВИД: вписывание поля, зум и панорама ----------
        // Три режима (выбираются в resize()):
        //  десктоп    — как всегда: канва «contain» вписывается в окно, без зума;
        //  иммерсивный — тач-устройство (pointer: coarse): враппер на весь экран,
        //               поле по ширине окна (cover, если кроп по высоте умеренный),
        //               щипок растит поле до zoomMax, палец двигает панораму;
        //  портрет-поток — телефон в портрете ≤700px: прежняя колонка
        //               панель/поле/панель, зум и панорама внутри контейнера поля.
        // Панорама двигает канву transform'ом — математика клика (getBoundingClientRect)
        // учитывает её сама, координаты клетки считаются верно при любом зуме.
        // Окно панорамы — .canvas-clip (обёртка вокруг канвы): мультиборд лежит
        // в том же контейнере ПОСЛЕ клипа и в портрет-потоке идёт под полем,
        // а не поверх него.
        const canvasBox = canvas.parentElement; // .canvas-clip — окно панорамы
        const isCoarse = window.matchMedia('(pointer: coarse)').matches;
        // порог портрет-потока — из конфига (CFG.view.portraitPx): та же ручка, что у
        // оверлея «поверни» (checkOrientation); CSS-правила портрета вешаются на
        // body.portrait-flow (класс ниже), чтобы число жило в одном месте.
        // Тач-устройство в портрете всегда идёт в поток (телефон и планшет):
        // планшет шире порога, но contain в иммерсивном режиме давал полосу поля
        // посреди пустого экрана (16:9-карта на 3:4-экране); колонка потока
        // заполняет экран панелями и держит поле крупным (cover по высоте клипа).
        // На десктопе поток включается только в узких портретных окнах (≤portraitPx) —
        // как раньше, без сюрпризов на широких мониторах.
        const portraitOrientQuery = window.matchMedia('(orientation: portrait)');
        const narrowPortraitQuery = window.matchMedia(`(orientation: portrait) and (max-width: ${CFG.view.portraitPx}px)`);
        let zoom = 1, panX = 0, panY = 0, baseScale = 0.2, panZoom = false;
        let viewKey = null; // «форма окна+режим» последней центровки панорамы (resize)
        // сохранённый масштаб (кнопки зума/щипок): применяется при первом resize,
        // панорама не сохраняется — новая сессия начинается с центрированной карты,
        // и после смены карты зум остаётся тем, к которому игрок привык
        try {
            if (isCoarse) {
                const sv = JSON.parse(localStorage.getItem('td_view') || 'null');
                if (sv && Number.isFinite(sv.z)) zoom = Math.min(CFG.view.zoomMax, Math.max(CFG.view.zoomMin, sv.z));
            }
        } catch (e) {}
        const activePointers = new Map();
        let dragBase = null, pinchBase = null, viewMoved = false, sharpTimer = null, suppressClickUntil = 0;

        // иммерсив: верхняя/нижняя панели лежат ПОВЕРХ клипа — сколько его высоты
        // они закрывают. Карта меньше клипа (⌂/сильное отдаление) центруется в
        // видимой полосе между панелями, а не под ними.
        function immersivePads() {
            if (!document.body.classList.contains('immersive')) return { top: 0, bottom: 0 };
            const topEl = document.getElementById('top-bar'), botEl = document.getElementById('bottom-bar');
            if (!topEl || !botEl) return { top: 0, bottom: 0 };
            const cr = canvasBox.getBoundingClientRect(), tr = topEl.getBoundingClientRect(), br = botEl.getBoundingClientRect();
            return {
                top: Math.max(0, Math.round(tr.bottom - cr.top)) + 4,
                bottom: Math.max(0, Math.round(cr.bottom - br.top)) + 4
            };
        }
        function clampPan() {
            const cw = canvasBox.clientWidth, ch = canvasBox.clientHeight;
            const w = parseFloat(canvas.style.width) || 0, h = parseFloat(canvas.style.height) || 0;
            panX = (w <= cw) ? (cw - w) / 2 : Math.min(0, Math.max(cw - w, panX));
            if (h <= ch) {
                const pad = immersivePads();
                const band = Math.max(0, ch - pad.top - pad.bottom);
                panY = pad.top + (band - h) / 2;
            } else {
                panY = Math.min(0, Math.max(ch - h, panY));
            }
            canvas.style.transform = `translate(${panX}px, ${panY}px)`;
        }
        function layoutCanvas() {
            const eff = baseScale * zoom;
            canvas.style.width = `${Math.round(VW * eff)}px`;
            canvas.style.height = `${Math.round(VH * eff)}px`;
            if (panZoom) clampPan(); // на десктопе канву центрует flex
        }
        function resize() {
            const portraitFlow = (isCoarse ? portraitOrientQuery : narrowPortraitQuery).matches;
            const wasPortrait = document.body.classList.contains('portrait-flow');
            panZoom = isCoarse; // десктоп не трогаем вообще
            document.body.classList.toggle('immersive', panZoom && !portraitFlow);
            document.body.classList.toggle('portrait-flow', portraitFlow); // CSS-стили портрета — по классу, не по медиа-запросу (порог — CFG.view.portraitPx)
            canvasBox.classList.toggle('panzoom', panZoom);
            if (portraitFlow && !wasPortrait) {
                // вошли в портрет: мультиборд сворачиваем по умолчанию — поле важнее;
                // заголовок «Убито врагов» разворачивает его обратно (плюс resize ниже)
                const multi = document.getElementById('multiboard');
                if (multi) {
                    multi.classList.add('collapsed');
                    const mbCheck = document.getElementById('mb-check');
                    if (mbCheck) mbCheck.checked = false; // галочка отражает свернутое состояние
                }
            }
            // отступ мультиборда от верха = фактический низ топ-панели + зазор.
            // На телефоне топ-панель в два ряда кнопок (~90px) — прежние
            // захардкоженные 64px прятали доску под панель, наружу выглядывал
            // пустой хвост. В портрет-потоке доска в потоке — переменная не нужна,
            // но и не мешает.
            {
                const topEl = document.getElementById('top-bar');
                const contEl = document.querySelector('.canvas-container');
                if (topEl && contEl && !portraitFlow) {
                    const off = Math.round(topEl.getBoundingClientRect().bottom - contEl.getBoundingClientRect().top) + 10;
                    document.documentElement.style.setProperty('--chrome-top', `${Math.max(10, off)}px`);
                }
            }
            // резерв ширины под мультиборд: доска fixed у правого края окна — канва
            // должна кончаться ДО неё, иначе правая дорожка с вратами под доской.
            // Признак десктопного позиционирования — position:fixed (портрет-поток
            // переопределяет в static, там доска в потоке и резерва не нужно).
            const mbEl = document.getElementById('multiboard');
            // резерв под доску + 24: 12 — зазор поле↔доска, ещё 12 — страховка на
            // рассинхрон ширины доски между расчётом scale и фактическим рендером
            // (на 1920x1200 без него канва дотягивалась до доски впритык, gapMB=-5)
            const mbW = (mbEl && getComputedStyle(mbEl).position === 'fixed') ? mbEl.offsetWidth + 24 : 0;
            const wrap = document.getElementById('game-wrapper');
            if (mbW) {
                wrap.style.marginLeft = '10px'; wrap.style.marginRight = 'auto'; // поле прижато влево, доска — в правом резерве
            } else {
                wrap.style.marginLeft = ''; wrap.style.marginRight = ''; // центрирование как раньше
            }
            if (!panZoom && !portraitFlow) {
                canvasBox.style.width = ''; canvasBox.style.height = ''; // режимы меняются: портретные размеры клипа не должны жить на десктопе
                // десктоп: поле целиком МЕЖДУ панелями — ни один путь не прячется.
                // Раньше канва масштабировалась почти на всё окно, а полупрозрачные
                // панели лежали поверх: в полный экран (1920x1080) верхний ряд
                // дорожки и башни на нём уходили под топ-панель.
                // 10+10 — отступы панелей от краёв окна, 14+14 — зазоры панель↔поле,
                // 16 — padding+рамка обёртки, 6 — рамка контейнера поля. Пол 0.12 — страховка.
                const topEl = document.getElementById('top-bar'), botEl = document.getElementById('bottom-bar');
                const topH = topEl ? topEl.offsetHeight : 0, botH = botEl ? botEl.offsetHeight : 0;
                const availW = window.innerWidth - CFG.view.windowMargin - mbW;
                // вырожденный кейс: на низком окне с широким текстом панели (узкий
                // десктоп 1280x600 — бар в шесть рядов) поле между панелями не
                // помещается даже на полу minScale — тогда панели поверх поля,
                // как раньше, лишь бы обёртка не давала скролл.
                if (topH + botH + 50 > window.innerHeight - 200) {
                    canvasBox.style.marginTop = ''; canvasBox.style.marginBottom = '';
                    baseScale = Math.max(CFG.view.minScale, Math.min(availW / VW, (window.innerHeight - CFG.view.windowMargin) / VH));
                } else {
                    const availH = window.innerHeight - topH - botH - 50;
                    baseScale = Math.max(CFG.view.minScale, Math.min(availW / VW, availH / VH));
                    // отодвигаем поле из-под панелей: панель в 10px от края, обёртка в 4px,
                    // зазор поле↔панель 8px
                    canvasBox.style.marginTop = `${topH ? topH + 14 : 0}px`;
                    canvasBox.style.marginBottom = `${botH ? botH + 14 : 0}px`;
                }
                // прижатие по горизонтали: раньше ширина wrapper равнялась канве
                // (body-центрирование сжимало его), теперь wrapper — вся ширина
                // окна и центрует канву по центру — она залезала под мультиборд
                // справа. С доской — прижим влево (доска в правом резерве), без —
                // как раньше, по центру. Центруется .canvas-container (родитель
                // клипа) — маргины ставим ему, flex-авто-маргины сильнее
                // align-items:center.
                const contBox = canvasBox.parentElement;
                if (mbW) { contBox.style.marginLeft = '10px'; contBox.style.marginRight = 'auto'; }
                else { contBox.style.marginLeft = ''; contBox.style.marginRight = ''; }
            } else if (portraitFlow) {
                // портрет-поток: колонка панель/поле/мультиборд/панель. Поле — cover по высоте
                // клипа: прежнее «contain» схлопывало контейнер по ширине мультиборда
                // (полка 144px из 366 видимых) и давало клетку 13px, в которую не попасть
                // пальцем; cover по высоте даёт клетку ~26px и панораму по горизонтали,
                // обзор всей карты — щипком наружу (zoomMin < 1).
                canvasBox.style.width = '100%';
                canvasBox.style.marginTop = ''; canvasBox.style.marginBottom = ''; // десктопные отступы из-под панелей не живут в потоке
                const topEl = document.getElementById('top-bar'), botEl = document.getElementById('bottom-bar'), multiEl = document.getElementById('multiboard');
                const chrome = (topEl ? topEl.offsetHeight : 0) + (botEl ? botEl.offsetHeight : 0) + (multiEl ? multiEl.offsetHeight : 0);
                // потолок 560px писан под телефон; на высоких экранах (планшет в
                // портрете) даём полю до 66% высоты окна — иначе колонка снова
                // расходится с полем-полосой и вокруг пусто
                const fieldCap = Math.max(560, Math.round(window.innerHeight * 0.66));
                const availH = Math.round(Math.max(240, Math.min(window.innerHeight - chrome - 56, fieldCap)));
                const cw = canvasBox.clientWidth;
                if (isCoarse) {
                    canvasBox.style.height = `${availH}px`;
                    baseScale = Math.max(CFG.view.minScale, Math.max(cw / VW, availH / VH));
                } else {
                    // узкое портретное окно десктопа (≤portraitPx): панорамы нет,
                    // поэтому поле вписываем целиком по ширине, а высоту клипа
                    // подгоняем под канву — иначе она торчит из клипа или
                    // колонка панелей вылезает за нижний край окна.
                    baseScale = Math.max(CFG.view.minScale, Math.min(cw / VW, availH / VH));
                    canvasBox.style.height = `${Math.round(VH * baseScale)}px`;
                }
            } else {
                // иммерсивный: клип растянут на весь контейнер — меряем его.
                // инлайн-размеры из портрета снимаем: clip спозиционирован inset:0,
                // а оставшийся style.height победил бы bottom:0 и срезал поле.
                canvasBox.style.width = ''; canvasBox.style.height = '';
                canvasBox.style.marginTop = ''; canvasBox.style.marginBottom = ''; // clip растянут inset:0 — десктопные отступы из-под панелей срезали бы поле
                // cover по ширине, если кроп по высоте ≤ coverRatio — поле крупнее
                // и без пустых полей по бокам; иначе честное вписывание.
                const cw = canvasBox.clientWidth, ch = canvasBox.clientHeight;
                const fitW = cw / VW, fitH = ch / VH;
                const contain = Math.max(CFG.view.minScale, Math.min(fitW, fitH));
                const cover = Math.max(fitW, fitH);
                baseScale = (cover <= contain * CFG.view.coverRatio) ? cover : contain;
                // letterbox: при contain канва меньше окна — сжимаем окно панорамы
                // до размера канвы и центрируем его. Без этого клип оставался
                // растянутым на весь экран, и вокруг поля зияли пустые зоны
                // (планшет в портрете: полоса поля 429px посреди клипа 1018px).
                // Инлайн перекрывает inset:0 из CSS; transform центрует клип, а
                // pan-трансформ живёт на самой канве и не конфликтует.
                const lw = Math.round(VW * baseScale), lh = Math.round(VH * baseScale);
                if (lw < cw || lh < ch) {
                    canvasBox.style.width = `${lw}px`;
                    canvasBox.style.height = `${lh}px`;
                    canvasBox.style.left = '50%';
                    canvasBox.style.top = '50%';
                    canvasBox.style.right = 'auto';
                    canvasBox.style.bottom = 'auto';
                    canvasBox.style.transform = 'translate(-50%, -50%)';
                } else {
                    // cover или точное совпадение: клип — всё окно, инлайн-центровку снимаем
                    canvasBox.style.left = ''; canvasBox.style.top = '';
                    canvasBox.style.right = ''; canvasBox.style.bottom = '';
                    canvasBox.style.transform = '';
                }
            }
            layoutCanvas();
            // физический буфер под реальный размер на экране — чёткость на любом окне;
            // на тач DPR капим жёстче (dprCapTouch): экономим кадры при зуме
            const eff = baseScale * zoom;
            const dpr = panZoom ? Math.min(DPR, CFG.view.dprCapTouch) : DPR;
            const q = Math.min(dpr, CFG.view.bufferCap / (VW * eff));
            // присваивание canvas.width/height ОЧИЩАЕТ буфер — делаем это только
            // при реальной смене размера. ResizeObserver дёргает resize() при
            // каждом изменении высоты панелей (массовый апгрейд перестраивает
            // selected-info — бар «дышит»): без гварда каждый вызов стирал канву
            // до следующей отрисовки — поле моргало при постройке/апгрейде.
            const bw = Math.max(1, Math.round(VW * eff * q));
            const bh = Math.max(1, Math.round(VH * eff * q));
            if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
            ctx.setTransform(canvas.width / VW, 0, 0, canvas.height / VH, 0, 0);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            // при входе в тач-режим или смене окна канва, увеличенная cover'ом,
            // прижималась к левому/верхнему краю: правый край карты с вратами
            // выхода был обрезан, пока игрок сам не догадался подвинуть поле.
            // Центрируем pan — виден центр карты. Ключ вида не даёт сбрасывать
            // панораму после каждого жеста: gestureSharp тоже вызывает resize(),
            // но размеры окна панорамы при этом не меняются.
            if (panZoom) {
                const bw = canvasBox.clientWidth, bh = canvasBox.clientHeight;
                const key = `${bw}x${bh}|${document.body.className}`;
                if (key !== viewKey) {
                    viewKey = key;
                    const w = Math.round(VW * eff), h = Math.round(VH * eff);
                    panX = (bw - w) / 2;
                    panY = (bh - h) / 2;
                    clampPan(); // центр окна; если карта меньше клипа — центр видимой полосы между панелями
                }
            } else {
                viewKey = '';
            }
            // зум-кнопки не должны прятаться под нижней панелью: в иммерсиве
            // панель fixed поверх клипа (inset:0) — поднимаем над ней; в
            // портрет-потоке панели в потоке и поле не перекрывают — у низа
            {
                const zc = document.getElementById('zoom-controls');
                if (zc && isCoarse) {
                    const botEl = document.getElementById('bottom-bar');
                    if (botEl) {
                        const cr = canvasBox.getBoundingClientRect(), br = botEl.getBoundingClientRect();
                        zc.style.bottom = (br.top < cr.bottom) ? `${Math.round(cr.bottom - br.top) + 12}px` : '12px';
                    }
                }
            }
        }
        // щипок/панорама: pointer-события, два пальца — зум вокруг середины,
        // один палец — панорама (работает, только когда канва больше окна)
        function gestureSharp() {
            if (sharpTimer) clearTimeout(sharpTimer);
            // после щипка сохраняем масштаб — восстановится при следующей загрузке
            sharpTimer = setTimeout(() => { sharpTimer = null; saveView(); resize(); }, 150); // резкий буфер после жеста
        }
        function onPointerDown(e) {
            if (!panZoom) return;
            if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) {} }
            activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (activePointers.size === 1) {
                dragBase = { x: e.clientX, y: e.clientY, panX, panY };
                viewMoved = false;
            } else if (activePointers.size === 2) {
                const pts = [...activePointers.values()];
                const cr = canvas.getBoundingClientRect(); // origin канвы без учёта текущего pan
                const ox = cr.left - panX, oy = cr.top - panY;
                pinchBase = {
                    dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
                    zoom0: zoom, ox, oy,
                    midV: { x: (pts[0].x + pts[1].x) / 2 - ox, y: (pts[0].y + pts[1].y) / 2 - oy }
                };
            }
        }
        function onPointerMove(e) {
            if (!panZoom || !activePointers.has(e.pointerId)) return;
            activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (activePointers.size >= 2 && pinchBase) {
                const pts = [...activePointers.values()];
                const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
                const ratio = dist / pinchBase.dist;
                zoom = Math.min(CFG.view.zoomMax, Math.max(CFG.view.zoomMin, pinchBase.zoom0 * ratio));
                // точка под серединой пальцев держится на месте: pan = mid − o − v·(z1/z0)
                const midX = (pts[0].x + pts[1].x) / 2, midY = (pts[0].y + pts[1].y) / 2;
                const k = zoom / pinchBase.zoom0;
                panX = midX - pinchBase.ox - pinchBase.midV.x * k;
                panY = midY - pinchBase.oy - pinchBase.midV.y * k;
                layoutCanvas();
                viewMoved = true;
            } else if (activePointers.size === 1 && dragBase) {
                const dx = e.clientX - dragBase.x, dy = e.clientY - dragBase.y;
                if (Math.abs(dx) + Math.abs(dy) > 8) viewMoved = true;
                panX = dragBase.panX + dx;
                panY = dragBase.panY + dy;
                layoutCanvas(); // clampPan отцентрует, если канва меньше окна — без дрожи
            }
        }
        function onPointerUp(e) {
            if (!panZoom || !activePointers.has(e.pointerId)) return;
            activePointers.delete(e.pointerId);
            if (activePointers.size === 1) {
                const rest = [...activePointers.values()][0];
                dragBase = { x: rest.x, y: rest.y, panX, panY };
                pinchBase = null;
            } else if (activePointers.size === 0) {
                dragBase = null; pinchBase = null;
                if (viewMoved) suppressClickUntil = performance.now() + 350; // жест — не тап: клик по клетке гасим
                gestureSharp();
            }
        }
        if (isCoarse) {
            canvas.addEventListener('pointerdown', onPointerDown);
            canvas.addEventListener('pointermove', onPointerMove);
            canvas.addEventListener('pointerup', onPointerUp);
            canvas.addEventListener('pointercancel', onPointerUp);
        }
        // ---------- ЗУМ НА КНОПКАХ (+/−/⌂) — настройка масштаба без щипка ----------
        // Кнопки живут на поле (правый нижний угол), тапают пальцем; масштаб
        // меняется вокруг центра окна и сохраняется в localStorage (td_view).
        function saveView() {
            try { localStorage.setItem('td_view', JSON.stringify({ z: zoom })); } catch (e) {}
        }
        function zoomAt(cx, cy, factor) {
            if (!panZoom) return;
            const z0 = zoom;
            zoom = Math.min(CFG.view.zoomMax, Math.max(CFG.view.zoomMin, z0 * factor));
            if (zoom === z0) return;
            const cr = canvas.getBoundingClientRect();
            const ox = cr.left - panX, oy = cr.top - panY;
            const k = zoom / z0;
            panX = cx - ox - (cx - ox) * k;
            panY = cy - oy - (cy - oy) * k;
            layoutCanvas();
            viewMoved = true;
            saveView();
        }
        function fitView() {
            // ⌂: вся карта в окне — zoom из «contain» масштаба канвы; в иммерсиве
            // панели поверх поля, поэтому вписываем в видимую полосу между ними
            if (!panZoom) return;
            const cw = canvasBox.clientWidth, ch0 = canvasBox.clientHeight;
            const pad = immersivePads();
            const ch = Math.max(60, ch0 - pad.top - pad.bottom);
            const eff = Math.max(0.01, Math.min(cw / VW, ch / VH));
            zoom = Math.min(CFG.view.zoomMax, Math.max(CFG.view.zoomMin, eff / baseScale));
            layoutCanvas();
            viewMoved = false;
            saveView();
        }
        if (isCoarse) {
            const zc = document.getElementById('zoom-controls');
            if (zc) {
                zc.style.display = 'flex';
                const step = CFG.view.zoomStep || 1.3;
                const tap = (el, fn) => { if (el) el.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); fn(); }); };
                tap(document.getElementById('zoom-in'),  () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, step));
                tap(document.getElementById('zoom-out'), () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / step));
                tap(document.getElementById('zoom-fit'), () => fitView());
            }
        }
        window.addEventListener('resize', resize);
        window.addEventListener('orientationchange', resize); // поворот телефона: resize срабатывает не всегда
        if (window.visualViewport) window.visualViewport.addEventListener('resize', resize); // сворачивание адресной строки
        resize();
        // первичный resize меряет панели до того, как JS достроит кнопки башен и
        // догрузятся шрифты: в портрете клип получал заниженный хром и наезжал на низ.
        // Пересчёт после первого кадра и после свопов шрифтов — раскладка сходится сама.
        requestAnimationFrame(resize);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => resize());
        // загрузочный скелет: своп шрифтов в первую секунду переодевает панельный
        // текст на глазах (скачок раскладки виден пользователю). Панели скрыты
        // классом .booting до готовности шрифтов ИЛИ 2.5с (гонка: шрифты могли
        // не загрузиться — не прячем игру навсегда). Снятие — с плавным проявлением
        // и resize: панель-высоты к этому моменту финальные.
        {
            let bootDone = false;
            const unboot = () => {
                if (bootDone) return;
                bootDone = true;
                document.body.classList.remove('booting');
                resize();
            };
            document.body.classList.add('booting');
            // fonts.ready и fonts.check ненадёжны (ready резолвится до старта
            // lazy-загрузок, check считает unloaded шрифт доступным), а до
            // первого использования FontFace вообще 'unloaded'. Форсируем
            // загрузку всех семейств fonts.load() и ждём промис — таймаут-гонка
            // 2.5с: шрифты могли не загрузиться — не прячем игру навсегда.
            const families = ['16px "Cormorant"', '16px "Cormorant Unicase"',
                '16px "Grenze Gotisch"', '16px "Ruslan Display"'];
            if (document.fonts && document.fonts.load) {
                Promise.all(families.map(q => document.fonts.load(q, 'Орда 123').catch(() => {})))
                    .then(unboot);
            }
            setTimeout(unboot, 2500);
        }
        // панели дорастают и после fonts.ready: игра доливает текст в кнопки/статы
        // (номера HP, «Авто-волна», объём) и бары на узких десктопах переносятся на
        // новые ряды. Единый наблюдатель: высота хрома всегда актуальна и десктопным
        // маргинам, и портрет-потоку. resize панели не двигает — цикла нет.
        if (window.ResizeObserver) {
            let roQueued = false;
            const ro = new ResizeObserver(() => {
                if (roQueued) return;
                roQueued = true;
                // setTimeout, а не rAF: rAF не тикает в фоновой вкладке/странице —
                // панель меняла размер, а resize зависал с промежуточными высотами
                // (поле заезжало под панели, пока вкладку не покажут)
                setTimeout(() => { roQueued = false; resize(); }, 0);
            });
            const tb = document.getElementById('top-bar'), bb = document.getElementById('bottom-bar');
            if (tb) ro.observe(tb);
            if (bb) ro.observe(bb);
        }
        // страховка сходимости: на старте шрифты/кнопки/RO меняют панели рывками,
        // гонки между ними изредка оставляли resize с промежуточными высотами —
        // первые 3с дотягиваем раскладку таймером (12 дешёвых вызовов)
        {
            const settleTimer = setInterval(resize, 250);
            setTimeout(() => clearInterval(settleTimer), 3000);
        }

        // ---------- GAME STATE ----------
        let gold = TD_BALANCE.start.gold, lives = TD_BALANCE.start.lives, waveNum = 0, waveActive = false, waveSpawningComplete = true, autoStart = false;
        let mana = 0, maxMana = TD_BALANCE.mana.max, manaRegen = TD_BALANCE.mana.regen;
        let enemies = [], towers = [], projectiles = [], effects = [], particles = [], floatingTexts = [];
        const PARTICLE_CAP = 700; // потолок частиц: на ×3 спавн утроен — без капа кадры проседают в мясо босс-волн
        let decals = []; // пятна крови на земле — рисуются ПОД сущностями, копятся как следы боёв
        let screenShake = 0;
        let stats = { towersBuilt: 0, goldEarned: 0, enemiesKilled: 0, wavesCompleted: 0 };
        let selectedTower = null, selectedBuildType = null; let massSelType = null;
        let gameSpeed = 1, paused = false, gameOver = false, victory = false;
        // цифры HP над врагами: по умолчанию скрыты, тумблер «Цифры» (верхняя панель и пауза).
        // Настройка per-карта — у каждой карты свои тумблеры, как и сейв
        let showHpNumbers = false;
        try { showHpNumbers = localStorage.getItem('td_hp_numbers_' + MAP_KEY) === '1'; } catch(e) {}
        let lightningCD = 0, frostCD = 0, fireRainCD = 0;
        let hoverCol = -1, hoverRow = -1;
        // длина по конфигу: добавишь врага/босса в balance.js — счётчик не сломается
        const killCount = Array(TD_BALANCE.enemies.length + TD_BALANCE.bosses.length).fill(0);
        // Очередь спавна в игровом времени (вместо setTimeout): работает с паузой,
        // ускорением и рестартом без гонок таймеров
        let spawnQueue = [];
        let spawnClock = 0;
        // пересчёт аур не каждый кадр: O(n²) пар врагов (wisp-аура) — главный
        // не-рендерный расход при толпе (126+ → ~14 fps в стрессе). Буст живёт
        // между тиками (сброс только в тике), 6 кадров ≈ 100мс — визуально
        // незаметно
        let auraTick = 0;
        let waveElapsed = 0;
        let autoTimer = -1;
        let totalPlayTime = 0; // секунд чистой игры

        function clearSpawnQueue() { spawnQueue = []; spawnClock = 0; }

        // ---------- PATH (карта — в js/map.js, TD_MAP.path) ----------
        const rawPath = TD_MAP.path;
        const waypoints = rawPath.map(([x,y]) => ({x,y}));
        const pathPoints = waypoints.map(p => ({ x: p.x * CELL + CELL/2, y: p.y * CELL + CELL/2 }));
        const pathSet = new Set(waypoints.map(p => `${p.x},${p.y}`));

        const decorations = [];
        for (let i=0; i<COLS; i++) for (let j=0; j<ROWS; j++) {
            if (pathSet.has(`${i},${j}`) || Math.random() >= TD_MAP.decor.density) continue;
            const roll = Math.random();
            const type = TD_MAP.decor.kinds.find(k => roll < k[0])[1];
            decorations.push({ col:i, row:j, type,
                ox: (Math.random()-0.5)*14, oy: (Math.random()-0.5)*10,
                s: 0.75 + Math.random()*0.5, hue: Math.random() });
        }
        const torches = [];
        // Факелы на обочине дороги: столбики рядом с путём (клетки дороги всё равно
        // незанятые для стройки — башням факелы не мешают). Шаг — из TD_MAP.torches
        for (let i=6; i<pathPoints.length-2; i+=TD_MAP.torches.everySeg) {
            const p = pathPoints[i], n = pathPoints[i+1];
            const dx = n.x - p.x, dy = n.y - p.y;
            const len = Math.hypot(dx, dy) || 1;
            const side = (Math.floor(i/TD_MAP.torches.everySeg) % 2 === 0) ? 1 : -1;
            torches.push({
                x: p.x + (-dy/len) * CELL * TD_MAP.torches.sideOffset * side,
                y: p.y + (dx/len) * CELL * TD_MAP.torches.sideOffset * side,
                offset: Math.random()*Math.PI*2,
                h: TD_MAP.torches.hMin + Math.random()*TD_MAP.torches.hVar
            });
        }
        // банки тумана для модификатора "Туман"
        const fogBanks = [];
        for (let i=0; i<TD_MAP.fog.count; i++) fogBanks.push({ x: Math.random()*VW, y: Math.random()*VH, r: TD_MAP.fog.rMin+Math.random()*TD_MAP.fog.rVar, vx: (Math.random()-0.5)*TD_MAP.fog.vxMax, vy: (Math.random()-0.5)*TD_MAP.fog.vyMax, ph: Math.random()*Math.PI*2 });
        // постоянный снегопад темы winter (DESIGN.md §8): отдельный массив, не particles —
        // боевые частицы не вытесняются, PARTICLE_CAP не расходуется
        const snowflakes = [];
        if (TD_THEME.weather && TD_THEME.weather.snow)
            for (let i=0; i<140; i++) snowflakes.push({ x: Math.random()*VW, y: Math.random()*VH, vx: (Math.random()-0.4)*26, vy: 45+Math.random()*75, s: 1.5+Math.random()*2.5 });

        // ---------- TOWERS ----------
        const towerDefs = TD_BALANCE.towers;

        // ---------- SPRITE ENGINE (тёмное фэнтези, процедурная живопись) ----------
        function hexShade(hex, k) {
            // k>0 — светлее, k<0 — темнее
            const n = parseInt(hex.slice(1), 16);
            let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
            if (k >= 0) { r += (255-r)*k; g += (255-g)*k; b += (255-b)*k; }
            else { r *= (1+k); g *= (1+k); b *= (1+k); }
            return `rgb(${r|0},${g|0},${b|0})`;
        }
        const SPRITE_Q = CFG.sprites.quality; // спрайты рендерятся в утроенном разрешении и уменьшаются при отрисовке
        function makeSprite(size, paint) {
            const c = document.createElement('canvas');
            c.width = size*SPRITE_Q; c.height = size*SPRITE_Q;
            paint(c.getContext('2d'), size*SPRITE_Q);
            return c;
        }
        // Существо: объёмное тело + глаза + черты по архетипу
        function paintCreature(g, s, d, kind, isBoss, frame = 0) {
            const cx = s/2, cy0 = s/2 + s*0.04, R = s*0.30;
            const ph = (frame / 4) * Math.PI * 2; // фаза цикла шага/взмаха
            const bob = (kind === 'wyrm' || kind === 'ghost' || kind === 'wisp') ? Math.sin(ph) * R * 0.12 : 0;
            const flap = kind === 'wyrm' ? Math.sin(ph) * R * 0.45 : 0;
            const cy = cy0 - bob;
            // каменная площадка-тень
            g.fillStyle = 'rgba(0,0,0,0.35)';
            g.beginPath(); g.ellipse(cx, s*0.82, R*0.95, R*0.32, 0, 0, 2*Math.PI); g.fill();
            // ноги наземных: диагональный шаг
            if (kind !== 'wyrm' && kind !== 'ghost' && kind !== 'wisp' && kind !== 'spider') {
                g.strokeStyle = hexShade(d.color, -0.6);
                g.lineWidth = s*0.05; g.lineCap = 'round';
                for (const side of [-1, 1]) for (let i = 0; i < 2; i++) {
                    const sw = Math.sin(ph + i * Math.PI + (side > 0 ? Math.PI : 0));
                    const lx = cx + side * R * (0.42 + i * 0.28);
                    g.beginPath();
                    g.moveTo(lx, cy + R*0.5);
                    g.lineTo(lx + sw * R * 0.35, cy + R * (1.15 - Math.abs(sw) * 0.22));
                    g.stroke();
                }
            }
            if (kind === 'ghost') g.globalAlpha = 0.75;
            // крылья (летуны и призраки)
            if (kind === 'wyrm' || kind === 'ghost') {
                g.fillStyle = hexShade(d.color, kind === 'ghost' ? 0.25 : -0.25);
                for (const side of [-1, 1]) {
                    g.beginPath();
                    g.moveTo(cx + side*R*0.5, cy - R*0.3);
                    g.quadraticCurveTo(cx + side*R*1.6, cy - R*1.15 - flap, cx + side*R*1.75, cy - R*0.1 - flap*0.7);
                    g.quadraticCurveTo(cx + side*R*1.1, cy - R*0.15 - flap*0.3, cx + side*R*0.55, cy + R*0.25);
                    g.closePath(); g.fill();
                }
            }
            // тело
            const grad = g.createRadialGradient(cx - R*0.35, cy - R*0.45, R*0.15, cx, cy, R*1.05);
            grad.addColorStop(0, hexShade(d.color, 0.5));
            grad.addColorStop(0.55, d.color);
            grad.addColorStop(1, hexShade(d.color, -0.45));
            g.fillStyle = grad;
            g.beginPath();
            if (kind === 'spider') { g.ellipse(cx, cy, R*1.15, R*0.85, 0, 0, 2*Math.PI); }
            else if (kind === 'wisp') { g.arc(cx, cy, R*0.8, 0, 2*Math.PI); }
            else { g.arc(cx, cy, R, 0, 2*Math.PI); }
            g.fill();
            g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = Math.max(1.5, s*0.02); g.stroke();
            // контровый свет
            g.fillStyle = 'rgba(255,235,200,0.22)';
            g.beginPath(); g.ellipse(cx - R*0.35, cy - R*0.42, R*0.4, R*0.22, -0.5, 0, 2*Math.PI); g.fill();
            // лапы паука
            if (kind === 'spider') {
                g.strokeStyle = hexShade(d.color, -0.55); g.lineWidth = s*0.025; g.lineCap = 'round';
                for (const side of [-1,1]) for (let i=0;i<3;i++) {
                    const ay = cy - R*0.5 + i*R*0.5;
                    const wave = Math.sin(ph + i*2.1 + (side > 0 ? Math.PI : 0)) * R*0.22;
                    g.beginPath(); g.moveTo(cx + side*R*0.7, ay);
                    g.quadraticCurveTo(cx + side*R*1.5, ay - R*0.45 - wave, cx + side*R*1.45, ay + R*0.35 - wave*0.5);
                    g.stroke();
                }
            }
            // рога/клыки
            if (kind === 'orc' || kind === 'brute' || isBoss) {
                g.fillStyle = '#e8ddc8';
                for (const side of [-1,1]) {
                    g.beginPath();
                    g.moveTo(cx + side*R*0.55, cy - R*0.55);
                    g.quadraticCurveTo(cx + side*R*0.95, cy - R*1.05, cx + side*R*0.5, cy - R*1.15);
                    g.quadraticCurveTo(cx + side*R*0.6, cy - R*0.8, cx + side*R*0.32, cy - R*0.62);
                    g.closePath(); g.fill();
                }
            }
            // посох мага
            if (kind === 'mage') {
                g.strokeStyle = '#5a3a22'; g.lineWidth = s*0.035; g.lineCap = 'round';
                g.beginPath(); g.moveTo(cx + R*0.75, cy + R*0.9); g.lineTo(cx + R*0.95, cy - R*1.0); g.stroke();
                const og = g.createRadialGradient(cx + R*0.95, cy - R*1.05, 1, cx + R*0.95, cy - R*1.05, R*0.4);
                og.addColorStop(0, '#cc88ff'); og.addColorStop(1, 'rgba(120,20,200,0.15)');
                g.fillStyle = og;
                g.beginPath(); g.arc(cx + R*0.95, cy - R*1.05, R*0.34, 0, 2*Math.PI); g.fill();
            }
            // щит рыцаря
            if (kind === 'knight' || kind === 'sentinel') {
                g.fillStyle = kind === 'sentinel' ? '#5a6a7a' : '#b8a24a';
                g.beginPath();
                g.moveTo(cx - R*1.05, cy - R*0.35);
                g.lineTo(cx - R*0.1, cy - R*0.5);
                g.lineTo(cx - R*0.1, cy + R*0.5);
                g.quadraticCurveTo(cx - R*0.6, cy + R*1.0, cx - R*1.05, cy + R*0.55);
                g.closePath(); g.fill();
                g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = s*0.015; g.stroke();
            }
            // глаза
            const eyeC = kind === 'ghost' || kind === 'wisp' ? '#aaf0ff' : (isBoss ? '#ffdd33' : '#ffe9b0');
            g.shadowColor = eyeC; g.shadowBlur = s*0.06;
            g.fillStyle = eyeC;
            if (kind === 'spider') {
                for (const sx of [-1,0,1]) for (const sy of [-1,1]) {
                    g.beginPath(); g.arc(cx + sx*R*0.35, cy - R*0.25 + sy*R*0.12, s*0.022, 0, 2*Math.PI); g.fill();
                }
            } else {
                g.beginPath(); g.arc(cx - R*0.3, cy - R*0.15, s*0.032, 0, 2*Math.PI); g.arc(cx + R*0.3, cy - R*0.15, s*0.032, 0, 2*Math.PI); g.fill();
            }
            g.shadowBlur = 0;
            if (kind === 'ghost') g.globalAlpha = 1;
            // золотая отделка боссов
            if (isBoss) {
                g.strokeStyle = 'rgba(255,200,80,0.8)'; g.lineWidth = s*0.02;
                g.beginPath(); g.arc(cx, cy, R*1.12, 0, 2*Math.PI); g.stroke();
            }
        }
        function creatureKind(d) {
            if (d.healer) return 'mage';
            if (d.shield) return 'knight';
            if (d.resist && d.resist.poison) return 'spider'; // паук и Королева пауков — по сопротивлению яду
            if (d.canInvisible) return 'ghost';
            if (d.auraSpeed) return 'wisp';
            if (d.flying) return 'wyrm';
            if (d.dmgShield) return 'sentinel';
            if (d.canInvuln || d.berserk) return 'brute';
            return 'beast';
        }
        // enemySprites/bossSprites создаются после объявления enemyBase/bossTypes
        const towerSprites = {};
        for (const key in towerDefs) towerSprites[key] = makeSprite(CFG.sprites.towerSize, (g,s) => paintTowerSprite(g, s, key, towerDefs[key]));
        // ---------- PNG-спрайты (этап 5): бестиарий в файлах, fallback — процедурные ----------
        // спрайты существ: файл задаётся полем sprite в таблице баланса — один источник;
        // позиционные списки ENEMY_FILES/BOSS_FILES (дублировали порядок таблиц) убраны
        const pngEnemies = TD_BALANCE.enemies.map(d => { const im = new Image(); im.src = 'assets/sprites/enemies/' + d.sprite + '.png'; return im; });
        const pngBosses = TD_BALANCE.bosses.map(d => { const im = new Image(); im.src = 'assets/sprites/bosses/' + d.sprite + '.png'; return im; });
        const pngTowers = {};
        const TOWER_FILES = { archer:'archer', cannon:'cannon', ice:'ice', magic:'magic', poison:'poison', lightning:'lightning', buffer:'drum', siege:'siege' };
        for (const k in TOWER_FILES) { const im = new Image(); im.src = 'assets/sprites/towers/' + TOWER_FILES[k] + '.png'; pngTowers[k] = im; }
        const pngOk = im => im.complete && im.naturalWidth > 0;
        // Вспышка попадания — ТОЛЬКО у боссов: силуэт спрайта, перекрашенный в белый
        // (кэш на изображение), поверх обычного спрайта с мягкой альфой 0.4.
        // Обычные юниты не мигают — их полоса HP читается без вспышки.
        const flashCache = new WeakMap();
        function flashSprite(im) {
            if (!im || !im.width) return null;
            let c = flashCache.get(im);
            if (!c) {
                c = document.createElement('canvas');
                c.width = im.width; c.height = im.height;
                const g = c.getContext('2d');
                g.drawImage(im, 0, 0);
                g.globalCompositeOperation = 'source-in';
                g.fillStyle = '#fff';
                g.fillRect(0, 0, c.width, c.height);
                flashCache.set(im, c);
            }
            return c;
        }
        // Ледяная корка заморозки — силуэт спрайта, залитый стылоым голубым
        // (source-atop сохраняет прозрачность), поверх — блики и снежная кайма.
        // Кэш на изображение-кадр, как у flashSprite
        const iceCache = new WeakMap();
        function iceSprite(im) {
            if (!im || !im.width) return null;
            let c = iceCache.get(im);
            if (!c) {
                c = document.createElement('canvas');
                c.width = im.width; c.height = im.height;
                const g = c.getContext('2d');
                g.drawImage(im, 0, 0);
                g.globalCompositeOperation = 'source-atop';
                g.fillStyle = 'rgba(140,200,250,0.62)';
                g.fillRect(0, 0, c.width, c.height);
                // светлые блики-грани: детерминированные позиции, «хрусталь»
                g.globalCompositeOperation = 'source-atop';
                g.fillStyle = 'rgba(235,250,255,0.85)';
                const W = c.width, H = c.height;
                [[0.3, 0.25, 0.1], [0.62, 0.4, -0.14], [0.42, 0.66, 0.08], [0.7, 0.18, 0.1]].forEach(([fx, fy, sl]) => {
                    g.save(); g.translate(W*fx, H*fy); g.rotate(sl);
                    g.fillRect(-W*0.02, -1.2, W*0.13, 2.4);
                    g.restore();
                });
                iceCache.set(im, c);
            }
            return c;
        }
        function paintTowerSprite(g, s, key, d) {
            const cx = s/2, baseY = s*0.68;
            // тень
            g.fillStyle = 'rgba(0,0,0,0.4)';
            g.beginPath(); g.ellipse(cx, s*0.82, s*0.34, s*0.12, 0, 0, 2*Math.PI); g.fill();
            // ствол башни (цилиндр)
            const bodyW = s*0.46, bodyH = s*0.42;
            const grad = g.createLinearGradient(cx - bodyW/2, 0, cx + bodyW/2, 0);
            grad.addColorStop(0, '#3a2a26'); grad.addColorStop(0.35, '#6a5248'); grad.addColorStop(0.7, '#54403a'); grad.addColorStop(1, '#2e211e');
            g.fillStyle = grad;
            g.fillRect(cx - bodyW/2, baseY - bodyH, bodyW, bodyH);
            // кирпичи
            g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 1;
            for (let i=1;i<4;i++) { g.beginPath(); g.moveTo(cx-bodyW/2, baseY - bodyH*i/4); g.lineTo(cx+bodyW/2, baseY - bodyH*i/4); g.stroke(); }
            // верхняя площадка (эллипс)
            g.fillStyle = '#7a6258';
            g.beginPath(); g.ellipse(cx, baseY - bodyH, bodyW*0.62, bodyW*0.2, 0, 0, 2*Math.PI); g.fill();
            g.fillStyle = '#8d7468';
            g.beginPath(); g.ellipse(cx, baseY - bodyH - 2, bodyW*0.55, bodyW*0.17, 0, 0, 2*Math.PI); g.fill();
            // зубцы
            g.fillStyle = '#6a5248';
            for (let i=0;i<5;i++) {
                const zx = cx - bodyW*0.55 + i*bodyW*0.27;
                g.fillRect(zx, baseY - bodyH - s*0.09, bodyW*0.14, s*0.09);
            }
            // эмблема типа
            const cy = baseY - bodyH - s*0.20;
            g.lineWidth = s*0.03; g.lineCap = 'round'; g.lineJoin = 'round';
            const emblem = d.projColor;
            g.shadowColor = emblem; g.shadowBlur = s*0.06;
            g.strokeStyle = emblem; g.fillStyle = emblem;
            switch(key) {
                case 'archer':
                    g.beginPath(); g.arc(cx, cy, s*0.13, -1.2, 1.2); g.stroke();
                    g.beginPath(); g.moveTo(cx - s*0.02, cy - s*0.12); g.lineTo(cx - s*0.02, cy + s*0.12); g.stroke();
                    break;
                case 'cannon':
                    g.fillStyle = '#222'; g.fillRect(cx - s*0.04, cy - s*0.11, s*0.10, s*0.22);
                    g.beginPath(); g.arc(cx - s*0.04, cy, s*0.09, 0, 2*Math.PI); g.fill();
                    break;
                case 'ice':
                    g.beginPath(); g.moveTo(cx, cy - s*0.14); g.lineTo(cx + s*0.09, cy); g.lineTo(cx, cy + s*0.14); g.lineTo(cx - s*0.09, cy); g.closePath();
                    g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke();
                    break;
                case 'magic': {
                    const og = g.createRadialGradient(cx, cy, 1, cx, cy, s*0.14);
                    og.addColorStop(0, '#f0c8ff'); og.addColorStop(0.5, emblem); og.addColorStop(1, 'rgba(80,0,120,0.1)');
                    g.fillStyle = og; g.beginPath(); g.arc(cx, cy, s*0.13, 0, 2*Math.PI); g.fill();
                    break; }
                case 'poison':
                    g.beginPath(); g.arc(cx, cy + s*0.03, s*0.09, 0, 2*Math.PI); g.fill();
                    g.fillRect(cx - s*0.025, cy - s*0.15, s*0.05, s*0.09);
                    break;
                case 'lightning':
                    g.beginPath(); g.moveTo(cx + s*0.05, cy - s*0.14); g.lineTo(cx - s*0.06, cy + s*0.02); g.lineTo(cx + s*0.01, cy + s*0.02); g.lineTo(cx - s*0.05, cy + s*0.14); g.lineTo(cx + s*0.08, cy - s*0.03); g.lineTo(cx, cy - s*0.03); g.closePath(); g.fill();
                    break;
                case 'buffer':
                    g.beginPath(); g.ellipse(cx, cy, s*0.12, s*0.09, 0, 0, 2*Math.PI); g.fill();
                    g.strokeStyle = '#e8ddc8'; g.lineWidth = s*0.02;
                    g.beginPath(); g.moveTo(cx, cy - s*0.12); g.lineTo(cx, cy - s*0.18); g.stroke();
                    break;
                case 'siege':
                    for (const a of [-0.6, 0.6]) {
                        g.save(); g.translate(cx, cy); g.rotate(a);
                        g.beginPath(); g.moveTo(-s*0.11, 0); g.lineTo(s*0.11, 0); g.stroke();
                        g.restore();
                    }
                    break;
            }
            g.shadowBlur = 0;
        }

        const towerBtnsDiv = document.getElementById('tower-buttons');
        function createTowerButtons() {
            towerBtnsDiv.innerHTML = '';
            for (let key in towerDefs) {
                const d = towerDefs[key];
                const dps = d.damage[0] > 0 ? (d.damage[0] / d.cooldown[0]).toFixed(0) : '—';
                const btn = document.createElement('div');
                btn.className = 'tower-btn';
                btn.dataset.type = key;
                btn.setAttribute('role', 'button');
                btn.setAttribute('tabindex', '0');
                btn.setAttribute('aria-label', `${d.name} — ${d.cost} золота`); // имя видно только на десктопе, для читалок — явная метка
                let tooltip;
                if (d.auraBuff) {
                    tooltip = `Бафф: +${d.auraBuff[0]*100}% | Радиус: ${d.auraRadius[0]}<br>${d.desc}`;
                } else {
                    tooltip = `Урон: ${d.damage[0]} | CD: ${d.cooldown[0]}с | DPS: ${dps}<br>${d.desc}`;
                }
                btn.innerHTML = `<img class="btn-sprite" src="assets/sprites/towers/${TOWER_FILES[key]}.png" alt=""> <span class="tname">${d.name}</span> (${d.cost}<span class="ic ic-gold"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="8" fill="#ffcf7a" stroke="#9a6a10" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="#9a6a10" stroke-width="1.5"/><path d="M12 9v6" stroke="#9a6a10" stroke-width="1.5"/></svg></span>)<div class="tower-tooltip" data-type="${key}">${tooltip}</div>`;
                const btnImg = btn.querySelector('img.btn-sprite');
                btnImg.addEventListener('error', () => { btnImg.src = towerSprites[key].toDataURL(); }, { once: true });
                // тултип fixed: живёт в body (чистый containing block — внутри
                // кнопки его «резал» overflow:hidden shine-эффекта, а fixed от
                // предков вёл себя непредсказуемо). Позиция — центр кнопки, над ней.
                // После выноса в body ищем свой тултип по data-type (btn.querySelector
                // больше не находит его — из-за этого тултип «умирал» после первого
                // наведения на кнопку), и гасим чужие .show — иначе при переходе
                // мыши между кнопками оставались висеть два тултипа.
                btn.addEventListener('mouseenter', () => {
                    let tt = document.body.querySelector(`.tower-tooltip[data-type="${key}"]`);
                    if (!tt) { tt = btn.querySelector('.tower-tooltip'); if (!tt) return; document.body.appendChild(tt); }
                    document.body.querySelectorAll('.tower-tooltip.show').forEach(x => x.classList.remove('show'));
                    tt.classList.add('show');
                    const r = btn.getBoundingClientRect();
                    tt.style.left = `${r.left + r.width/2}px`;
                    tt.style.top = `${r.top - 6}px`;
                    // clamp: тултип не должен вылезать за края окна
                    const tr = tt.getBoundingClientRect();
                    if (tr.left < 8) tt.style.left = `${parseFloat(tt.style.left) + (8 - tr.left)}px`;
                    else if (tr.right > window.innerWidth - 8) tt.style.left = `${parseFloat(tt.style.left) - (tr.right - window.innerWidth + 8)}px`;
                });
                btn.addEventListener('mouseleave', () => {
                    const tt = document.body.querySelector(`.tower-tooltip[data-type="${key}"].show`);
                    if (tt) tt.classList.remove('show');
                });
                btn.addEventListener('click', () => {
                    if (paused || gameOver || victory) return;
                    selectedBuildType = selectedBuildType === key ? null : key;
                    selectedTower = null;
                    updateSelectedInfo();
                    saveGame(); // помним выбранную башню между сессиями
                    document.querySelectorAll('.tower-btn').forEach(b => b.classList.remove('active'));
                    if (selectedBuildType) btn.classList.add('active');
                });
                towerBtnsDiv.appendChild(btn);
            }
        }
        createTowerButtons();

        // ---------- ENEMIES ----------
        const enemyBase = TD_BALANCE.enemies;
        const bossTypes = TD_BALANCE.bosses;
        const AB = TD_BALANCE.abilities; // числовые ручки способностей — из конфига
        // спрайты существ (нужны enemyBase/bossTypes)
        const ANIM_FRAMES = CFG.sprites.animFrames; // кадры цикла шага/взмаха на существо (fallback)
        const enemySprites = enemyBase.map(d => Array.from({length: ANIM_FRAMES}, (_, f) => makeSprite(CFG.sprites.enemySize, (g,s) => paintCreature(g, s, d, creatureKind(d), false, f))));
        const bossSprites = bossTypes.map(d => Array.from({length: ANIM_FRAMES}, (_, f) => makeSprite(CFG.sprites.bossSize, (g,s) => paintCreature(g, s, d, creatureKind(d), true, f))));
        // URL спрайтов для иконок килл-листа (PNG по полю sprite из баланса) — считаем один раз
        const killIconUrls = [...pngEnemies, ...pngBosses].map(im => im.src);

        function getDifficultyMultiplier(wave) {
            // плавная экспонента вместо ступеней: волна 10 ≈ ×2.0, 20 ≈ ×4.3, 30 ≈ ×9.3
            return Math.pow(TD_BALANCE.economy.hpGrowth, wave - 1);
        }
        function getArmorMultiplier(wave) {
            // броня растёт втрое медленнее HP, чтобы не упираться в кап 60%
            return 1 + (getDifficultyMultiplier(wave) - 1) * TD_BALANCE.economy.armorGrowth;
        }

        class Enemy {
            constructor(typeIndex, waveNumber, isBoss=false) {
                const src = isBoss ? bossTypes[typeIndex] : enemyBase[typeIndex];
                if (!src) { this.emoji = '❓'; this.alive = false; return; }
                const mult = getDifficultyMultiplier(waveNumber);
                this.maxHp = Math.floor(src.hp * mult);
                this.hp = this.maxHp;
                this.baseSpeed = src.speed;
                this.armor = Math.floor(src.armor * getArmorMultiplier(waveNumber));
                // модификатор волны (waveNumber 0-based, getWaveMod ждёт номер с 1)
                const mod = getWaveMod(waveNumber + 1);
                if (mod) {
                    const mfx = TD_BALANCE.waveFx;
                    if (mod.id === 'speed') this.baseSpeed *= mfx.speedMult;
                    if (mod.id === 'armor') this.armor += mfx.armorAdd;
                    if (mod.id === 'regen') this.regen = mfx.regenRate;
                    if (mod.id === 'shield') this.waveShield = mfx.shieldCut;
                }
                this.resist = src.resist || {};
                this.reward = Math.max(1, Math.round(src.reward * TD_BALANCE.economy.rewardMult)); // экономика строже
                this.color = src.color;
                this.size = src.size || 1.0;
                this.emoji = src.emoji || '❓';
                this.berserk = src.berserk || false;
                this.healer = src.healer || false;
                this.shield = src.shield || false;
                this.shieldActive = this.shield;
                this.canInvisible = src.canInvisible || false;
                this.canInvuln = src.canInvuln || false;
                this.dmgShield = src.dmgShield || false;
                this.auraSpeed = src.auraSpeed || 0;
                this.auraRadius = src.auraRadius || 0;
                this.invisible = false;
                this.invisibleTimer = 0;
                this.invisibleCD = 0;
                this.invuln = false;
                this.invulnTimer = 0;
                this.dmgShieldActive = false;
                this.dmgShieldTimer = 0;
                this.dmgShieldCD = AB.dmgShield.startCd;
                this.speedBoost = 1;
                this.isBoss = isBoss;
                this.typeIndex = typeIndex;
                this.pathIdx = 0;
                this.x = pathPoints[0].x;
                this.y = pathPoints[0].y;
                this.flying = src.flying || false;
                this.slowFactor = 1;
                this.slowTimer = 0;
                this.alive = true;
                this.healCD = 0;
                this.frozen = false;
                this.dotDamage = 0;
                this.dotCorr = 0;    // коррозия от яда: пока тикает дот, броня плавится
                this.curseAmp = 0;   // проклятие Чернокнижника: цель получает +curseAmp урона
                this.curseTimer = 0;
                this.dotTimer = 0;
                this.dotTickTimer = 0;
                this.frozenTimer = 0;
            }
            update(dt) {
                if (!this.alive) return;
                if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt); // вспышка (только боссы) гаснет быстро
                if (this.regen && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + this.maxHp * this.regen * dt);
                if (this.invisible) { this.invisibleTimer -= dt; if (this.invisibleTimer <= 0) this.invisible = false; }
                if (this.invisibleCD > 0) this.invisibleCD -= dt;
                if (this.invuln) { this.invulnTimer -= dt; if (this.invulnTimer <= 0) this.invuln = false; }
                if (this.dmgShield) {
                    if (this.dmgShieldCD > 0) this.dmgShieldCD -= dt;
                    if (this.dmgShieldCD <= 0 && !this.dmgShieldActive) { this.dmgShieldActive = true; this.dmgShieldTimer = AB.dmgShield.dur; this.dmgShieldCD = AB.dmgShield.cd; }
                    if (this.dmgShieldActive) { this.dmgShieldTimer -= dt; if (this.dmgShieldTimer <= 0) this.dmgShieldActive = false; }
                }
                if (this.frozen) { this.frozenTimer -= dt; if (this.frozenTimer <= 0) this.frozen = false; return; }
                if (this.curseTimer > 0) this.curseTimer -= dt;
                if (this.slowTimer > 0) { this.slowTimer -= dt; if (this.slowTimer <= 0) this.slowFactor = 1; }
                if (this.dotTimer > 0) {
                    this.dotTimer -= dt;
                    this.dotTickTimer += dt;
                    if (this.dotTickTimer >= AB.dotTick) {
                        this.dotTickTimer -= AB.dotTick;
                        this.takeDamage(this.dotDamage, 'poison', true, true);
                        if (!this.alive) return;
                    }
                }
                const baseForCalc = (this.berserk && this.hp < this.maxHp*AB.berserk.hpThreshold) ? this.baseSpeed*AB.berserk.speedMult : this.baseSpeed;
                const effSpeed = baseForCalc * this.slowFactor * (this.speedBoost || 1);
                if (this.pathIdx >= pathPoints.length-1) {
                    this.alive = false;
                    const livesLost = this.isBoss ? AB.leakLivesBoss : AB.leakLives;
                    lives -= livesLost;
                    playLeak();
                    if (lives <= 0) gameOver = true;
                    return;
                }
                const target = pathPoints[this.pathIdx+1];
                const dx = target.x - this.x, dy = target.y - this.y;
                const dist = Math.hypot(dx, dy);
                if (dist < 2) { this.pathIdx++; this.x = target.x; this.y = target.y; }
                else {
                    const step = Math.min(effSpeed * dt, dist);
                    this.x += (dx / dist) * step;
                    this.y += (dy / dist) * step;
                    this.animT = (this.animT || 0) + (step / CELL) * (this.flying ? 1.5 : 1); // фаза анимации от пройденного пути
                    if (step >= dist) this.pathIdx++;
                }
                if (this.healer) {
                    this.healCD -= dt;
                    if (this.healCD <= 0) {
                        this.healCD = AB.healer.cd;
                        enemies.forEach(e => { if (e!==this && e.alive && Math.hypot(this.x-e.x, this.y-e.y) < AB.healer.radius) e.hp = Math.min(e.maxHp, e.hp + AB.healer.power); });
                    }
                }
            }
            takeDamage(amount, damageType='physical', ignoreArmor=false, fromDot=false) {
                if (!this.alive) return;
                if (this.invuln) return;
                if (!fromDot && this.shieldActive && this.shield) { this.shieldActive = false; return; }
                let dmg = amount;
                if (this.dmgShieldActive) dmg *= (1 - AB.dmgShield.cut);
                if (this.waveShield) dmg *= (1 - this.waveShield);
                if (!ignoreArmor) {
                    // коррозия яда: активный дот плавит броню (алхимик вскрывает цели для всей команды)
                    const armorEff = Math.max(0, this.armor - (this.dotTimer > 0 ? (this.dotCorr || 0) : 0));
                    const armorReduction = Math.min(AB.armorCap, armorEff / (armorEff + AB.armorK));
                    dmg *= (1 - armorReduction);
                }
                if (this.resist[damageType]) dmg *= (1 - this.resist[damageType]);
                if (this.curseTimer > 0 && this.curseAmp > 0) dmg *= (1 + this.curseAmp); // проклятие — от ВСЕХ источников, включая яд
                if (dmg < AB.minDamage) dmg = AB.minDamage;
                this.hp -= dmg;
                if (this.isBoss && !fromDot && !this.invisible) this.hitFlash = 0.12; // мягкая вспышка только у боссов: доты не мигают — тикают 4 раза в секунду
                if (this.hp <= 0) {
                    this.alive = false;
                    gold += this.reward;
                    stats.goldEarned += this.reward;
                    stats.enemiesKilled++;
                    const idx = this.isBoss ? enemyBase.length + this.typeIndex : this.typeIndex;
                    if (idx >= 0 && idx < killCount.length) killCount[idx]++;
                    playExplosion();
                    floatingTexts.push({ x: this.x, y: this.y - 10, text: '+' + this.reward, life: 1.0, vy: -40 });
                    // смерть в тёмном фэнтези: брызги тёмной крови (падают), пепел, восходящая душа
                    const nBlood = this.isBoss ? 22 : 12;
                    for (let i = 0; i < nBlood; i++) {
                        const angle = Math.random() * Math.PI * 2;
                        const speed = 40 + Math.random() * 90;
                        particles.push({ x: this.x, y: this.y, vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed - 40, life: 0.5 + Math.random()*0.5, color: Math.random()<0.5 ? 'rgba(74,14,14,0.9)' : 'rgba(45,8,8,0.9)', g: 260 });
                    }
                    for (let i = 0; i < (this.isBoss ? 10 : 6); i++) {
                        particles.push({ x: this.x + (Math.random()-0.5)*16, y: this.y + (Math.random()-0.5)*10, vx: (Math.random()-0.5)*20, vy: -20 - Math.random()*35, life: 0.9 + Math.random()*0.7, color: 'rgba(115,110,105,0.55)' });
                    }
                    for (let i = 0; i < (this.isBoss ? 3 : 1); i++) {
                        particles.push({ x: this.x + (Math.random()-0.5)*8, y: this.y - 6, vx: (Math.random()-0.5)*8, vy: -34 - Math.random()*14, life: 1.1 + Math.random()*0.5, color: 'rgba(168,190,210,0.5)' });
                    }
                    decals.push({ x: this.x, y: this.y + 6, r: this.isBoss ? 26 : 14, timer: 5, maxTimer: 5, rot: Math.random()*Math.PI, seed: Math.random() });
                    if (decals.length > 40) decals.shift();
                } else if (!fromDot) {
                    if (this.canInvisible && !this.invisible && this.invisibleCD <= 0) { this.invisible = true; this.invisibleTimer = AB.invisible.dur; this.invisibleCD = AB.invisible.cd; }
                    if (this.canInvuln && !this.invuln) { this.invuln = true; this.invulnTimer = AB.invuln.dur; }
                }
            }
            applySlow(factor, dur) { if (factor < this.slowFactor || this.slowTimer <= 0) { this.slowFactor = factor; this.slowTimer = dur; } }
            applyFreeze(dur) { this.frozen = true; if (dur > this.frozenTimer) this.frozenTimer = dur; }
            applyDot(damagePerTick, totalDuration, corr=0) {
                if (damagePerTick >= this.dotDamage || this.dotTimer <= 0) {
                    const wasActive = this.dotTimer > 0;
                    this.dotDamage = damagePerTick; this.dotTimer = totalDuration; this.dotTickTimer = 0;
                    this.dotCorr = wasActive ? Math.max(this.dotCorr || 0, corr) : corr; // истёкший дот не оставляет коррозию
                }
            }
        }

        // ---------- TOWER CLASS ----------
        class Tower {
            constructor(col, row, type) { this.col=col; this.row=row; this.type=type; this.level=1; this.cdTimer=0; this.target=null; this.buffMult=1; this.kickT=0; this.kickAng=0; }
            get cfg() {
                const d = towerDefs[this.type]; const l = this.level-1;
                return { damage:d.damage[l], range:d.range[l], cooldown:d.cooldown[l], aoe:d.aoe?d.aoe[l]:0, aoeFalloff:d.aoeFalloff||0, slow:d.slow?d.slow[l]:0,
                    // нейтральный ноль вместо литеральных фолбэков (2.5/3/80 дублировали баланс и разошлись с ним):
                    // способность не задана у башни в balance.js — значит её нет; значения нужны только башням с этой способностью
                    slowDur:d.slowDur||0, ignoreArmor:d.ignoreArmor||false, dotDmg:d.dotDmg?d.dotDmg[l]:0, dotDur:d.dotDur||0,
                    chain:d.chain?d.chain[l]:0, chainRange:d.chainRange||0, chainDecay:d.chainDecay||1, multishot:d.multishot?d.multishot[l]:1,
                    multishotDmg:d.multishotDmg?d.multishotDmg[l]:1,
                    freezeChance:d.freezeChance?d.freezeChance[l]:0, freezeDur:d.freezeDur?d.freezeDur[l]:0,
                    epidemic:d.epidemic?d.epidemic[l]:0, targets:d.targets||'any',
                    corr:d.corr?d.corr[l]:0,
                    curse:d.curse?d.curse[l]:0, curseDur:d.curseDur||0,
                    pierceLen:d.pierceLen||0, pierceW:d.pierceW||0, pierceMult:d.pierceMult||0,
                    damageType:d.damageType, projColor:d.projColor, projSpeed:d.projSpeed,
                    auraBuff:d.auraBuff?d.auraBuff[l]:0, auraRadius:d.auraRadius?d.auraRadius[l]:0,
                    level:this.level };
            }
            upgradeCost() { return this.level<TD_BALANCE.maxLevel ? TD_BALANCE.economy.upgradeBase + this.level*TD_BALANCE.economy.upgradeStep : null; }
            sellValue() { let sum = towerDefs[this.type].cost; for (let i=1; i<this.level; i++) sum += TD_BALANCE.economy.upgradeBase + i*TD_BALANCE.economy.upgradeStep; return Math.floor(sum*TD_BALANCE.economy.sellRatio); }
            update(dt, enemiesList) {
                // затухание отдачи: кадр-полтора пинка, потом башня спокойна
                if (this.kickT > 0) this.kickT = Math.max(0, this.kickT - dt / 0.18);
                this.cdTimer -= dt; this.target = null;
                if (this.type === 'buffer') return;
                let best = Infinity;
                const cx = (this.col+0.5)*CELL, cy = (this.row+0.5)*CELL;
                const noFly = this.cfg.targets === 'ground'; // «не бьёт летунов» — из конфига башни
                for (let e of enemiesList) { if (!e.alive || e.invisible || (noFly && e.flying)) continue; const d = Math.hypot(cx - e.x, cy - e.y); if (d <= this.cfg.range && d < best) { best=d; this.target=e; } }
                if (this.target && this.cdTimer <= 0) { this.attack(this.target); this.cdTimer = this.cfg.cooldown; }
            }
            attack(primary) {
                const cfg = this.cfg; const sx = (this.col+0.5)*CELL, sy = (this.row+0.5)*CELL;
                // отдача башни: спрайт статичен, поэтому реакция на выстрел — смещением в отрисовке
                this.kickT = 1; this.kickAng = Math.atan2(primary.y - sy, primary.x - sx);
                const bcfg = Object.assign({}, cfg, { damage: cfg.damage * (this.buffMult || 1) });
                if (this.type === 'lightning') {
                    // Настоящая цепная молния: удар МГНОВЕННЫЙ (без снарядов), разряд прыгает
                    // по целям от последней поражённой, урон затухает за прыжок (chainDecay).
                    // Визуал — зигзаг-арки по фактическим прыжкам (точки дрожи фиксируются
                    // один раз, чтобы линия не мигала между кадрами).
                    const targets = [primary]; const dmul = [1];
                    let last = primary; let remaining = cfg.chain - 1;
                    let potential = enemies.filter(e => e.alive && e !== primary && !e.invisible);
                    while (remaining>0 && potential.length>0) {
                        potential.sort((a,b)=>Math.hypot(last.x-a.x,last.y-a.y)-Math.hypot(last.x-b.x,last.y-b.y));
                        const next = potential.find(e => Math.hypot(last.x-e.x,last.y-e.y) <= cfg.chainRange);
                        if (!next) break; targets.push(next); dmul.push(dmul[dmul.length-1]*cfg.chainDecay);
                        potential = potential.filter(e => e!==next); last = next; remaining--;
                    }
                    const segs = [];
                    const jag = (x1,y1,x2,y2) => {
                        const pts = [], d = Math.hypot(x2-x1, y2-y1), n = Math.max(2, Math.floor(d/24));
                        for (let i=1; i<n; i++) { const k = i/n; pts.push([x1+(x2-x1)*k+(Math.random()-0.5)*12, y1+(y2-y1)*k+(Math.random()-0.5)*12]); }
                        return pts;
                    };
                    let px = sx, py = sy; // от ствола и далее — от каждой поражённой цели
                    targets.forEach((t, i) => {
                        segs.push({ x1:px, y1:py, x2:t.x, y2:t.y, pts:jag(px,py,t.x,t.y) });
                        px = t.x; py = t.y;
                        if (t.alive) {
                            t.takeDamage(bcfg.damage * dmul[i], cfg.damageType, cfg.ignoreArmor);
                            effects.push({type:'spark', x:t.x, y:t.y, color:cfg.projColor, timer:0.3});
                        }
                    });
                    effects.push({type:'chainArc', x:sx, y:sy, color:cfg.projColor, timer:0.22, maxTimer:0.22, segs});
                } else if ((cfg.multishot||1) > 1) {
                    // Мультивыстрел: число стрел — из конфига (archer: [1,1,1,3]). Доп. стрелы
                    // бьют слабее (multishotDmg) и ТОЛЬКО по другим целям: сваливание всего
                    // веера в primary делало 4 ур. имбой (×3 урона в одну цель)
                    const inRange = enemies.filter(en => en.alive && en !== primary && !en.invisible && Math.hypot(sx - en.x, sy - en.y) <= cfg.range);
                    const targets = [primary];
                    while (targets.length < cfg.multishot && inRange.length > 0) {
                        const idx = Math.floor(Math.random()*inRange.length);
                        targets.push(inRange[idx]);
                        inRange.splice(idx, 1);
                    }
                    targets.forEach((tgt, i) => {
                        const ox = i===0 ? 0 : (i===1 ? -10 : 10);
                        const oy = i===0 ? 0 : -6;
                        const pcfg = i===0 ? bcfg : Object.assign({}, bcfg, { damage: bcfg.damage * cfg.multishotDmg });
                        projectiles.push(new Projectile(sx+ox, sy+oy, tgt, this.type, pcfg));
                    });
                    effects.push({type:'multishot', x:sx, y:sy, color:cfg.projColor, timer:0.3, maxTimer:0.3,
                        angs: targets.map(t => Math.atan2(t.y - sy, t.x - sx))});
                } else { projectiles.push(new Projectile(sx, sy, primary, this.type, bcfg)); }
                playShootThrottled(this.type);
                // Вспышка выстрела — по-разному для пород башен, БЕЗ старой звезды в центре:
                // пороховые — сноп пламени из ствола, лучник — спуск тетивы, чародеи — ореол в цвет снаряда
                const powder = (this.type === 'cannon' || this.type === 'siege');
                const kind = powder ? 'powder' : (this.type === 'archer' ? 'bow' : 'cast');
                const ang = Math.atan2(primary.y - sy, primary.x - sx);
                effects.push({type:'muzzle', x:sx, y:sy, color:cfg.projColor, timer:0.15, big:powder, ang, kind});
            }
        }

        class Projectile {
            constructor(x,y,target,type,cfg) { this.x=x; this.y=y; this.target=target; this.type=type; this.speed=cfg.projSpeed; this.damage=cfg.damage; this.aoe=cfg.aoe||0; this.aoeFalloff=cfg.aoeFalloff||0; this.pierceLen=cfg.pierceLen||0; this.pierceW=cfg.pierceW||0; this.pierceMult=cfg.pierceMult||0; this.slow=cfg.slow||0; this.slowDur=cfg.slowDur||0; this.ignoreArmor=cfg.ignoreArmor||false; this.dotDmg=cfg.dotDmg||0; this.dotDur=cfg.dotDur||0; this.curse=cfg.curse||0; this.curseDur=cfg.curseDur||0; this.freezeChance=cfg.freezeChance||0; this.freezeDur=cfg.freezeDur||0; this.epidemic=cfg.epidemic||0; this.corr=cfg.corr||0; this.noFly=(cfg.targets==='ground'); this.damageType=cfg.damageType; this.color=cfg.projColor; this.alive=true; this.level=cfg.level||1; this.trail=[]; }
            update(dt) {
                if (this.target && this.target.alive && !this.target.invisible) { this.tx = this.target.x; this.ty = this.target.y; }
                if (!this.target || !this.target.alive || this.target.invisible) {
                    // ретаргет: выстрел не пропадает — снаряд переводится на ближайшего
                    // живого врага рядом с прежней точкой (баланс: без этого фокус-огонь
                    // терял ~25% урона в трупы переднего врага)
                    const rx = this.tx !== undefined ? this.tx : this.x, ry = this.ty !== undefined ? this.ty : this.y;
                    let best = null, bestD = TD_BALANCE.projRetarget;
                    for (const e of enemies) {
                        if (!e.alive || e.invisible) continue;
                        if (this.noFly && e.flying) continue;
                        const d = Math.hypot(rx - e.x, ry - e.y);
                        if (d < bestD) { bestD = d; best = e; }
                    }
                    if (best) { this.target = best; this.tx = best.x; this.ty = best.y; }
                    else if (this.aoe > 0 && this.tx !== undefined) { this.hit(); return; } // AOE рванёт в последней точке
                    else { this.alive = false; return; }
                }
                // шлейф: последние позиции
                this.trail.push({x:this.x, y:this.y});
                if (this.trail.length > 7) this.trail.shift();
                const dx=this.target.x-this.x, dy=this.target.y-this.y, dist=Math.hypot(dx,dy);
                this.animT = (this.animT||0) + dt;
                if (dist > 0.01) this.dir = Math.atan2(dy, dx); // ориентация вытянутых снарядов (стрела/осколок/болт)
                if (dist < 6) { this.hit(); return; }
                const step = Math.min(this.speed * dt, dist);
                this.x += (dx / dist) * step;
                this.y += (dy / dist) * step;
                if (step >= dist) this.hit();
            }
            hit() {
                const hx = this.tx !== undefined ? this.tx : this.target.x;
                const hy = this.ty !== undefined ? this.ty : this.target.y;
                if (this.aoe>0) {
                    effects.push({type:'explosion', x:hx, y:hy, radius:this.aoe, timer:0.5});
                    enemies.forEach(e=>{
                        if(!e.alive || e.invisible) return;
                        if (this.noFly && e.flying) return; // «не бьёт летунов» — и осколками тоже (раньше сплэш их задевал)
                        const d = Math.hypot(hx-e.x, hy-e.y);
                        if (d <= this.aoe) {
                            // форма взрыва: ядро (45% радиуса) — полный урон, дальше линейное
                            // затухание до ×(1−aoeFalloff) на кайме. Спад по всему радиусу
                            // (замер A/B) ронял босс-волну 5: −12 жизней против −2 без чанка
                            const core = this.aoe * 0.45;
                            const k = d <= core ? 1 : 1 - this.aoeFalloff * ((d - core) / (this.aoe - core));
                            e.takeDamage(this.damage * k, this.damageType, this.ignoreArmor);
                        }
                    });
                } else {
                    this.target.takeDamage(this.damage, this.damageType, this.ignoreArmor);
                    if (this.curse > 0 && this.target.alive && (this.target.curseTimer <= 0 || this.curse >= this.target.curseAmp)) {
                        // проклятие: усиливаем/обновляем, слабым не перекрываем сильное
                        this.target.curseAmp = this.curse; this.target.curseTimer = this.curseDur;
                    }
                    if (this.slow>0) this.target.applySlow(this.slow, this.slowDur);
                    if (this.dotDmg>0) {
                        if (this.type === 'poison') playPoisonHit();
                        this.target.applyDot(this.dotDmg/ (this.dotDur/AB.dotTick), this.dotDur, this.corr);
                        if (this.type === 'poison' && this.epidemic > 0) {
                            enemies.forEach(e => { if (e.alive && !e.invisible && e !== this.target && Math.hypot(this.target.x - e.x, this.target.y - e.y) <= this.epidemic) e.applyDot(this.dotDmg / (this.dotDur/AB.dotTick), this.dotDur, this.corr); });
                        }
                    }
                    if (this.pierceLen > 0) {
                        // Осадная: болт прошивает строй насквозь — коридор ЗА целью вдоль полёта;
                        // primary уже получил полный урон, задетые в коридоре — pierceMult
                        const dirA = this.dir !== undefined ? this.dir : Math.atan2(this.target.y - this.y, this.target.x - this.x);
                        const dx = Math.cos(dirA), dy = Math.sin(dirA);
                        const pierced = [];
                        for (const e of enemies) {
                            if (!e.alive || e.invisible || e === this.target) continue;
                            if (this.noFly && e.flying) continue;
                            const ex = e.x - hx, ey = e.y - hy;
                            const along = ex*dx + ey*dy;
                            if (along < -10 || along > this.pierceLen) continue; // чуть позади цели прощаем (центры клеток)
                            if (Math.abs(-ex*dy + ey*dx) <= this.pierceW) {
                                e.takeDamage(this.damage * this.pierceMult, this.damageType, this.ignoreArmor);
                                pierced.push(e);
                            }
                        }
                        effects.push({type:'pierceLine', x:hx, y:hy, ang:dirA, len:this.pierceLen, color:this.color, timer:0.18, maxTimer:0.18});
                        pierced.forEach(e => effects.push({type:'spark', x:e.x, y:e.y, color:this.color, timer:0.3}));
                    }
                    effects.push({type:'spark', x:this.target.x, y:this.target.y, color:this.color, timer:0.3});
                }
                if (this.freezeChance && Math.random() < this.freezeChance) { this.target.applyFreeze(this.freezeDur); playFreeze(); effects.push({type:'freeze', x:this.target.x, y:this.target.y, timer:1.0}); }
                this.alive=false;
            }
        }

        // ---------- WAVE MODIFIERS ----------
        const waveMods = TD_BALANCE.waveMods;
        function getWaveMod(n) { return n >= TD_BALANCE.modsFromWave ? waveMods[(n - TD_BALANCE.modsFromWave) % waveMods.length] : null; }

        // ---------- WAVES ----------
        const waves = TD_BALANCE.waves;

        // ---------- GAME FLOW ----------
        // Сейв: версия схемы (v) + валидация при загрузке. localStorage может быть
        // недоступен (приватный режим Safari, переполнение квоты) — saveGame зовётся
        // из игрового цикла (конец волны) и из кликов, необработанное исключение
        // остановило бы игру. Битый/чужой сейв — не интерпретируем «как получится»,
        // а отбрасываем: NaN-урон башни делает врага неуязвимым (takeDamage: dmg<min).
        // сейв per-карта: прогресс/башни одной карты не переносятся на другую
        // (дороги и запреты стройки разные). Легаси td_save (до реестра карт)
        // один раз мигрирует в ключ цитадели.
        const SAVE_KEY = 'td_save_' + MAP_KEY, SAVE_VERSION = 1;
        try {
            if (!localStorage.getItem(SAVE_KEY) && localStorage.getItem('td_save')) {
                localStorage.setItem(SAVE_KEY, localStorage.getItem('td_save'));
                localStorage.removeItem('td_save');
            }
        } catch (e) { /* играем без сейва */ }
        const numOr = (v, dflt, min, max) => (typeof v === 'number' && isFinite(v)) ? Math.min(max, Math.max(min, v)) : dflt;

        function saveGame() {
            const state = { v: SAVE_VERSION, gold, lives, waveNum, mana, towers: towers.map(t => ({ col: t.col, row: t.row, type: t.type, level: t.level })), stats, autoStart, killCount, soundEnabled, gameSpeed, buildType: selectedBuildType, volume };
            try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { /* играем без сейва */ }
        }

        function loadGame() {
            let saved = null;
            try { saved = localStorage.getItem(SAVE_KEY); } catch (e) { return false; }
            if (!saved) return false;
            try {
                const state = JSON.parse(saved);
                // старая/чужая версия схемы — сейв не читаем, начинаем заново
                if (state.v !== SAVE_VERSION) { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} return false; }
                gold = numOr(state.gold, TD_BALANCE.start.gold, 0, 1e9);
                lives = numOr(state.lives, TD_BALANCE.start.lives, 0, TD_BALANCE.start.lives);
                waveNum = numOr(state.waveNum, 0, 0, TD_BALANCE.waves.length);
                mana = numOr(state.mana, 0, 0, TD_BALANCE.mana.max);
                const st = (state.stats && typeof state.stats === 'object') ? state.stats : {};
                stats = { towersBuilt: numOr(st.towersBuilt, 0, 0, 1e9), goldEarned: numOr(st.goldEarned, 0, 0, 1e9), enemiesKilled: numOr(st.enemiesKilled, 0, 0, 1e9), wavesCompleted: numOr(st.wavesCompleted, 0, 0, 1e9) };
                autoStart = typeof state.autoStart === 'boolean' ? state.autoStart : false;
                if (state.killCount) for (let i=0; i<killCount.length && i<state.killCount.length; i++) killCount[i] = numOr(state.killCount[i], 0, 0, 1e9);
                if (typeof state.soundEnabled === 'boolean') {
                    soundEnabled = state.soundEnabled;
                    TDAudio.setEnabled(soundEnabled);
                    document.getElementById('sound-btn').innerHTML = soundBtnLabel();
                }
                if (CFG.timing.speeds.includes(state.gameSpeed)) { gameSpeed = state.gameSpeed; document.getElementById('speed-btn').innerHTML = speedBtnLabel(); }
                if (state.volume !== undefined) setVolume(numOr(state.volume, CFG.sound.defaultVolume, 0, 1));
                // валидация башен: неизвестный тип/уровень/клетка в сейве → Tower.cfg дал бы
                // undefined (NaN-урон, враг неуязвим для такой башни) — бракуем запись целиком.
                // Плюс дорожные проверки: сейв мог прийти с другой карты (или легаси-миграции) —
                // клетка на дороге или дубликат клетки = брак
                const seenCells = new Set();
                towers = (Array.isArray(state.towers) ? state.towers : []).filter(t =>
                    t && typeof t === 'object' && towerDefs[t.type] &&
                    Number.isInteger(t.col) && Number.isInteger(t.row) &&
                    t.col >= 0 && t.col < CFG.view.cols && t.row >= 0 && t.row < CFG.view.rows &&
                    Number.isInteger(t.level) && t.level >= 1 && t.level <= TD_BALANCE.maxLevel &&
                    !pathSet.has(t.col + ',' + t.row) &&
                    !seenCells.has(t.col + ',' + t.row) && seenCells.add(t.col + ',' + t.row)
                ).map(t => { const tw = new Tower(t.col, t.row, t.type); tw.level = t.level; return tw; });
                if (state.buildType && towerDefs[state.buildType]) {
                    selectedBuildType = state.buildType;
                    const btn = document.querySelector('.tower-btn[data-type="' + state.buildType + '"]');
                    if (btn) btn.classList.add('active');
                }
                const autoBtn = document.getElementById('auto-btn');
                autoBtn.innerHTML = autoBtnLabel(autoStart);
                autoBtn.classList.toggle('is-off', !autoStart);
                // заставляем updateUI перерисовать значения, иначе дисплей
                // показывает стартовые 200, хотя золото восстановлено
                prevGold = null; prevLives = null;
                return true;
            } catch(e) { return false; }
        }

        function resetGame() {
            clearSpawnQueue();
            autoTimer = -1; waveElapsed = 0;
            gold = TD_BALANCE.start.gold; lives = TD_BALANCE.start.lives; waveNum = 0; waveActive = false; waveSpawningComplete = true;
            enemies = []; towers = []; projectiles = []; effects = []; particles = []; floatingTexts = []; decals = [];
            selectedTower = null; selectedBuildType = null; massSelType = null; gameSpeed = 1; paused = false;
            gameOver = false; victory = false; lightningCD = 0; frostCD = 0; fireRainCD = 0;
            hoverCol = -1; hoverRow = -1; screenShake = 0;
            stats = { towersBuilt: 0, goldEarned: 0, enemiesKilled: 0, wavesCompleted: 0 };
            killCount.fill(0);
            mana = 0;
            totalPlayTime = 0;
            prevGold = null; prevLives = null; // updateUI перерисует значения
            try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
            document.getElementById('victory-overlay').style.display = 'none';
            document.getElementById('pause-overlay').style.display = 'none';
            document.getElementById('pause-btn').innerHTML = pauseBtnLabel(false);
            document.getElementById('speed-btn').innerHTML = '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 4l9 8-9 8z" fill="#c9c2b4"/><path d="M12 4l9 8-9 8z" fill="#c9c2b4"/></svg></span> x1';
            document.getElementById('sound-btn').innerHTML = soundBtnLabel();
            document.getElementById('start-wave-btn').disabled = false;
            document.querySelectorAll('.tower-btn').forEach(b => b.classList.remove('active'));
            updateUI(); updateSelectedInfo();
        }

        function startWave() {
            if (waveActive || waveNum >= waves.length || gameOver || victory || paused) return;
            clearSpawnQueue();
            waveActive = true; waveSpawningComplete = false;
            waveElapsed = 0;
            const defs = waves[waveNum]; enemies = []; projectiles = []; effects = [];
            let delay = 0; // секунды игрового времени
            defs.forEach(group => {
                if (group.boss !== undefined) {
                    spawnQueue.push({ t: delay, boss: group.boss });
                    delay += TD_BALANCE.bossGap;
                } else {
                    for (let i=0; i<group.count; i++) spawnQueue.push({ t: delay + i*TD_BALANCE.spawnInterval, type: group.type });
                    delay += group.count * TD_BALANCE.spawnInterval;
                }
            });
            spawnQueue.sort((a,b) => a.t - b.t);
            spawnClock = 0;
            const mod = getWaveMod(waveNum + 1);
            if (mod) {
                showToast(`${mod.icon} Волна ${waveNum + 1}: ${mod.name} — ${mod.sub}`);
                // name/sub — отдельные поля конфига, раньше баннер парсил строку по двоеточию
                effects.push({type:'modBanner', text: mod.name.toUpperCase(), sub: mod.sub || '', timer:2.6, maxTimer:2.6});
            }
            document.getElementById('start-wave-btn').disabled = true;
            playWaveStart();
        }

        function checkWaveEnd() {
            if (!waveActive || !waveSpawningComplete) return;
            if (enemies.every(e => !e.alive)) {
                waveActive = false;
                // бонус за скорость: на длинных петлях карты волны идут ~90с —
                // старый порог 20с не срабатывал никогда; теперь быстрая зачистка всё же вознаграждается
                const bonusGold = Math.max(0, Math.floor(TD_BALANCE.economy.clearBonusBase - waveElapsed * TD_BALANCE.economy.clearBonusDecay));
                if (bonusGold > 0) {
                    gold += bonusGold;
                    floatingTexts.push({ x: VW/2, y: 100, text: `+${bonusGold} бонус!`, life: 1.5, vy: -30 });
                }
                stats.wavesCompleted++;
                waveNum++;
                saveGame();
                if (waveNum >= waves.length) {
                    victory = true;
                    document.getElementById('victory-overlay').style.display = 'flex';
                    document.getElementById('overlay-title').textContent = 'ПОБЕДА ОРДЫ!';
                    showEndStats();
                    document.getElementById('start-wave-btn').disabled = true;
                    playVictory();
                    try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
                } else {
                    document.getElementById('start-wave-btn').disabled = false;
                    if (autoStart && !paused && !gameOver) {
                        autoTimer = CFG.timing.autoStartDelay; // сек игрового времени до авто-старта
                    }
                }
            }
        }

        // Предвычисленный путь молнии: точки основного русла от неба до цели +
        // 2-3 короткие ветви. Возвращает {pts, brs} — рендер не дрожит между кадрами
        function boltPath(tx, ty, step, jag) {
            const pts = [];
            let cx = tx;
            for (let y = 0; y < ty; y += step) { cx += (Math.random()-0.5)*jag; pts.push([cx, y]); }
            pts.push([tx, ty]);
            const brs = [];
            const n = 2 + Math.floor(Math.random()*2);
            for (let b = 0; b < n; b++) {
                const from = pts[Math.floor(pts.length * (0.25 + Math.random()*0.5))];
                if (!from) continue;
                const bp = [[from[0], from[1]]];
                let bx = from[0], by = from[1];
                const dir = Math.random() < 0.5 ? -1 : 1;
                for (let s = 0; s < 3; s++) { bx += dir*(7+Math.random()*10); by += 8+Math.random()*14; bp.push([bx, by]); }
                brs.push(bp);
            }
            return { pts, brs };
        }
        function castLightning() {
            if (paused || gameOver || victory) return;
            if (lightningCD>0) return;
            const sp = TD_BALANCE.spells.lightning;
            if (mana<sp.mana) { playError(); showToast('Нужно ' + sp.mana + ' маны'); return; }
            mana-=sp.mana; lightningCD=sp.cd; playLightning();
            const dmg = Math.floor(sp.dmg * (1 + waveNum * TD_BALANCE.spellDmgGrowth));
            // Гнев небес: залп ветвящихся молний + вспышка. Русло каждого болта и
            // его ветви предвычислены при касте (boltPath) — линия стабильна между
            // кадрами, дрожит только мерцание альфы (как chainArc шамана)
            for (let i=0; i<16; i++) { const sx=Math.random()*VW, sy=100+Math.random()*(VH-200);
                effects.push({type:'lightningStrike', x:sx, y:sy, timer:0.45, maxTimer:0.45, ...boltPath(sx, sy, 15, 26)});
                effects.push({type:'strikeGlow', x:sx, y:sy, timer:0.55, maxTimer:0.55});
            }
            screenShake = Math.max(screenShake, 0.4);
            effects.push({type:'spellTint', color:'255,255,180', timer:0.14, maxTimer:0.14});
            effects.push({type:'spellTint', color:'255,255,100', timer:0.55, maxTimer:0.55});
            enemies.forEach(e=>{
                if(e.alive && !e.invisible) {
                    e.takeDamage(dmg, 'lightning');
                    effects.push({type:'lightningBolt', x:e.x, y:e.y, timer:0.35, maxTimer:0.35, ...boltPath(e.x, e.y, 10, 22)});
                    effects.push({type:'boltImpact', x:e.x, y:e.y, timer:0.3, maxTimer:0.3});
                    for (let i=0;i<14;i++) { const a=Math.random()*Math.PI*2, s=70+Math.random()*110; particles.push({x:e.x, y:e.y, vx:Math.cos(a)*s, vy:Math.sin(a)*s, life:0.5+Math.random()*0.45, color:Math.random()<0.6?'#ffdd00':'#ff8822'}); }
                }
            });
            for (let i=0; i<35; i++) particles.push({x:Math.random()*VW, y:0, vx:0, vy:100+Math.random()*140, life:1.0+Math.random()*0.5, color:'#ffcc44'});
        }
        function castFrost() {
            if (paused || gameOver || victory) return;
            if (frostCD>0) return;
            const sp = TD_BALANCE.spells.frost;
            if (mana<sp.mana) { playError(); showToast('Нужно ' + sp.mana + ' маны'); return; }
            mana-=sp.mana; frostCD=sp.cd; playFrost();
            const dmg = Math.floor(sp.dmg * (1 + waveNum * TD_BALANCE.spellDmgGrowth));
            effects.push({type:'frostSpread', x:VW/2, y:VH/2, maxRadius:1150, timer:1.1, maxTimer:1.1, rays: 16, seed: Math.random()*10});
            effects.push({type:'spellTint', color:'150,210,255', timer:0.7, maxTimer:0.7});
            // осколки льда с неба + морозные пятна (осколки вращаются и вспыхивают)
            for (let i=0; i<14; i++) effects.push({type:'iceShard', x:Math.random()*VW, y:-40-Math.random()*200, vx:60+Math.random()*80, vy:520+Math.random()*160, rot:Math.random()*2-1, rotSpd:Math.random()*4-2, timer:1.4, maxTimer:1.4});
            effects.push({type:'frostEdge', timer:2.2, maxTimer:2.2});
            for (let i=0; i<10; i++) effects.push({type:'frostPatch', x:Math.random()*VW, y:Math.random()*VH, r:50+Math.random()*70, timer:4, maxTimer:4, seed:Math.random()*10});
            enemies.forEach(e=>{ if(e.alive && !e.invisible) { e.applySlow(sp.slowFactor, sp.slowDur); e.applyFreeze(sp.freeze); e.takeDamage(dmg, 'ice');
                effects.push({type:'frostRing', x:e.x, y:e.y, maxRadius:60, timer:0.6, maxTimer:0.6});
                for (let i=0;i<8;i++) { const a=Math.random()*Math.PI*2, s=40+Math.random()*60; particles.push({x:e.x, y:e.y, vx:Math.cos(a)*s, vy:Math.sin(a)*s, life:0.9, color:'#aaddff'}); }
            } });
            for (let i=0; i<45; i++) particles.push({x:Math.random()*VW, y:Math.random()*VH, vx:(Math.random()-0.5)*30, vy:20+Math.random()*40, life:1.5+Math.random()*1.2, color:'rgba(190,225,255,0.85)'});
        }
        function castFireRain() {
            if (paused || gameOver || victory) return;
            if (fireRainCD>0) return;
            const sp = TD_BALANCE.spells.fireRain;
            if (mana<sp.mana) { playError(); showToast('Нужно ' + sp.mana + ' маны'); return; }
            mana-=sp.mana; fireRainCD=sp.cd; playFire();
            const dmg = Math.floor(sp.dmg * (1 + waveNum * TD_BALANCE.spellDmgGrowth));
            // Метеоритный дождь: больше снарядов + выжженная земля.
            // При истечении таймера метеора (update-фильтр effects) на его цели
            // спавнится meteorImpact — ударная волна, искры и дым
            for (let i=0; i<30; i++) effects.push({type:'fireballFall', x:Math.random()*VW, y:0, targetY:100+Math.random()*(VH-200), timer:0.8+i*0.02, maxTimer:0.8+i*0.02, w:i, wob: Math.random()*2-1});
            screenShake = Math.max(screenShake, 0.3);
            effects.push({type:'spellTint', color:'255,100,50', timer:0.8, maxTimer:0.8});
            for (let i=0; i<12; i++) effects.push({type:'scorch', x:Math.random()*VW, y:Math.random()*VH, r:34+Math.random()*46, timer:5, maxTimer:5, seed:Math.random()*10});
            effects.push({type:'spellTint', color:'255,100,50', timer:0.7, maxTimer:0.7});
            enemies.forEach(e=>{ if(e.alive && !e.invisible) { e.takeDamage(dmg, 'fire'); e.applyDot(Math.round(sp.dot * (1 + waveNum * sp.dotGrowth)), sp.dotDur);
                effects.push({type:'fireExplosion', x:e.x, y:e.y, timer:0.5, maxTimer:0.5});
                for (let i=0;i<10;i++) { const a=Math.random()*Math.PI*2, s=50+Math.random()*80; particles.push({x:e.x, y:e.y, vx:Math.cos(a)*s, vy:Math.sin(a)*s, life:0.6+Math.random()*0.4, color:'#ff4400'}); }
            } });
            for (let i=0; i<25; i++) particles.push({x:Math.random()*VW, y:0, vx:(Math.random()-0.5)*40, vy:100+Math.random()*150, life:0.8+Math.random()*0.4, color:'#ff6600'});
        }

        // UI
        // Кнопки спеллов: контент меняется только при смене состояния (готов/КД),
        // цифра КД фиксированной ширины — иначе панель дёргается каждый кадр
        function initSpellBtn(id, tip) {
            const el = document.getElementById(id);
            el.dataset.ready = el.innerHTML;
            el.dataset.icon = el.querySelector('.ic') ? el.querySelector('.ic').outerHTML : '';
            el.dataset.tip = tip;
            el._last = null;
            return el;
        }
        function spellBtnUI(id, cd, cost) {
            const el = document.getElementById(id);
            if (!el.dataset.ready) initSpellBtn(id, '');
            const html = cd > 0
                ? el.dataset.icon + ' <span class="cd">' + String(Math.ceil(cd)).padStart(2,'0') + 'с</span>'
                : el.dataset.ready;
            el.disabled = cd > 0 || mana < cost;
            if (el._last !== html) { el.innerHTML = html; el._last = html; }
        }
        // стоимости на кнопках и в aria — из конфига (в разметке значения по умолчанию)
        [['lightning-btn', 'lightning'], ['frost-btn', 'frost'], ['fire-rain-btn', 'fireRain']].forEach(p => {
            const el = document.getElementById(p[0]), cost = TD_BALANCE.spells[p[1]].mana;
            el.innerHTML = el.innerHTML.replace(/\(\d+</, '(' + cost + '<');
            el.setAttribute('aria-label', (el.getAttribute('aria-label') || '').replace(/\d+ маны/, cost + ' маны'));
        });
        const spL = TD_BALANCE.spells.lightning, spF = TD_BALANCE.spells.frost, spR = TD_BALANCE.spells.fireRain;
        initSpellBtn('lightning-btn', 'Гнев небес — ' + spL.dmg + ' урона всем врагам (+' + Math.round(TD_BALANCE.spellDmgGrowth*100) + '% за волну). ' + spL.mana + ' маны, КД ' + spL.cd + 'с');
        initSpellBtn('frost-btn', 'Ледяной шторм — ' + spF.dmg + ' урона, заморозка ' + spF.freeze + 'с, замедление ' + Math.round((1-spF.slowFactor)*100) + '% на ' + spF.slowDur + 'с. ' + spF.mana + ' маны, КД ' + spF.cd + 'с');
        initSpellBtn('fire-rain-btn', 'Огненный дождь — ' + spR.dmg + ' урона и горение, усиливается с волной. ' + spR.mana + ' маны, КД ' + spR.cd + 'с');

        // Всплывающий тултип способностей: текст пересобирается при КАЖДОМ показе —
        // урон и длительности эффектов показываются для текущей волны (урон спеллов
        // и горение растут с waveNum, формулы — те же, что в castLightning/castFrost/
        // castFireRain), а не статичное описание из initSpellBtn
        const spellTip = document.getElementById('spell-tip');
        const spellTipText = {
            'lightning-btn': () => { const s = TD_BALANCE.spells.lightning, g = TD_BALANCE.spellDmgGrowth;
                return 'Гнев небес — урон ' + Math.floor(s.dmg * (1 + waveNum * g)) +
                    ' всем врагам (растёт +' + Math.round(g*100) + '% за волну). Мгновенный залп. ' +
                    s.mana + ' маны, КД ' + s.cd + 'с'; },
            'frost-btn': () => { const s = TD_BALANCE.spells.frost, g = TD_BALANCE.spellDmgGrowth;
                return 'Ледяной шторм — урон ' + Math.floor(s.dmg * (1 + waveNum * g)) +
                    ', заморозка ' + s.freeze + 'с, замедление ' + Math.round((1-s.slowFactor)*100) + '% на ' + s.slowDur + 'с. ' +
                    s.mana + ' маны, КД ' + s.cd + 'с'; },
            'fire-rain-btn': () => { const s = TD_BALANCE.spells.fireRain, g = TD_BALANCE.spellDmgGrowth;
                return 'Огненный дождь — урон ' + Math.floor(s.dmg * (1 + waveNum * g)) +
                    ', горение ' + Math.round(s.dot * (1 + waveNum * s.dotGrowth)) + ' в течение ' + s.dotDur + 'с (усиливается с волной). ' +
                    s.mana + ' маны, КД ' + s.cd + 'с'; },
        };
        function showSpellTip(el) {
            const names = { 'lightning-btn': 'Молния', 'frost-btn': 'Ледяной шторм', 'fire-rain-btn': 'Огненный дождь' };
            spellTip.innerHTML = '<span class="tip-title">' + (names[el.id] || '') + '</span>' + (spellTipText[el.id] ? spellTipText[el.id]() : el.dataset.tip);
            spellTip.style.display = 'block';
            const r = el.getBoundingClientRect();
            let x = r.left + r.width/2, y = r.bottom + 10;
            spellTip.style.left = '0px'; spellTip.style.top = '0px';
            const tr = spellTip.getBoundingClientRect();
            x = Math.max(10, Math.min(window.innerWidth - tr.width - 10, x));
            if (y + tr.height > window.innerHeight - 10) y = r.top - tr.height - 10;
            spellTip.style.left = x + 'px';
            spellTip.style.top = y + 'px';
        }
        function hideSpellTip() { spellTip.style.display = 'none'; }
        ['lightning-btn','frost-btn','fire-rain-btn'].forEach(id => {
            const el = document.getElementById(id);
            el.addEventListener('mouseenter', () => showSpellTip(el));
            el.addEventListener('mouseleave', hideSpellTip);
            el.addEventListener('click', hideSpellTip);
        });
        let prevGold = gold, prevLives = lives;
        function updateUI() {
            const goldEl = document.getElementById('gold-display');
            const livesEl = document.getElementById('lives-display');
            if (gold !== prevGold) {
                goldEl.textContent = gold;
                goldEl.parentElement.classList.remove('pulse');
                void goldEl.parentElement.offsetWidth;
                goldEl.parentElement.classList.add('pulse');
                prevGold = gold;
            }
            if (lives !== prevLives) {
                livesEl.textContent = lives;
                livesEl.parentElement.classList.remove('danger');
                void livesEl.parentElement.offsetWidth;
                livesEl.parentElement.classList.add(lives <= 5 ? 'danger' : 'pulse');
                prevLives = lives;
            }
            const curMod = getWaveMod(waveNum + (waveActive ? 1 : 0));
            // иконка мода — в слоте фиксированной ширины, строка меняется только при изменении
            const waveHtml = `${waveNum}/${waves.length}<span class="wm">${waveActive && curMod ? curMod.icon : ''}</span>`;
            if (waveHtml !== updateUI.lastWaveHtml) {
                updateUI.lastWaveHtml = waveHtml;
                document.getElementById('wave-display').innerHTML = waveHtml;
            }
            // Mana bar (+ классы регена/полноты, недоделанные ранее)
            const manaPct = (mana / maxMana) * 100;
            const manaFill = document.getElementById('mana-bar-fill');
            manaFill.style.width = `${manaPct}%`;
            manaFill.classList.toggle('regen', waveActive && mana < maxMana);
            manaFill.classList.toggle('full', mana >= maxMana);
            const manaShown = Math.floor(mana);
            if (manaShown !== updateUI.lastMana) {
                updateUI.lastMana = manaShown;
                document.getElementById('mana-text').textContent = `${manaShown} / ${maxMana}`;
            }
            // Spell buttons: перерисовка только при изменении, КД фиксированной ширины
            // цены из конфига: раньше тут стояли захардкоженные 300/400/500 и
            // блокировка кнопки расходилась с ценой на кнопке при правке баланса
            spellBtnUI('lightning-btn', lightningCD, spL.mana);
            spellBtnUI('frost-btn', frostCD, spF.mana);
            spellBtnUI('fire-rain-btn', fireRainCD, spR.mana);
            const kl = document.getElementById('kill-list');
            let html = '';
            enemyBase.forEach((t,i)=> html += `<div class="kill-row"><span><img class="kill-icon" src="${killIconUrls[i]}" data-emoji="${t.emoji}" alt="">${t.name}</span><span>${killCount[i]}</span></div>`);
            bossTypes.forEach((t,i)=> html += `<div class="kill-row"><span><img class="kill-icon" src="${killIconUrls[enemyBase.length + i]}" data-emoji="${t.emoji}" alt="">${t.name}</span><span>${killCount[enemyBase.length + i]}</span></div>`);
            // Перерисовываем только при изменении, а не каждый кадр
            if (html !== updateUI.lastKillHtml) {
                updateUI.lastKillHtml = html;
                kl.innerHTML = html;
            }
            const sp = document.getElementById('stats-panel');
            const spHtml = `Башен: ${stats.towersBuilt}<br>Золота: ${stats.goldEarned}<br>Убито: ${stats.enemiesKilled}<br>Волн: ${stats.wavesCompleted}`;
            if (sp && spHtml !== updateUI.lastStatsHtml) { updateUI.lastStatsHtml = spHtml; sp.innerHTML = spHtml; }
        }

        function updateSelectedInfo() {
            const info = document.getElementById('selected-info');
            const goldIco = (n) => n + '<span class="ic ic-gold"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="8" fill="#ffcf7a" stroke="#9a6a10" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="#9a6a10" stroke-width="1.5"/><path d="M12 9v6" stroke="#9a6a10" stroke-width="1.5"/></svg></span>';
            // Массовый режим: все башни одного типа
            if (massSelType && !selectedTower) {
                const d = towerDefs[massSelType];
                const list = towers.filter(t => t.type === massSelType);
                const upg = list.filter(t => t.level < TD_BALANCE.maxLevel);
                const upgCost = upg.reduce((s,t) => s + t.upgradeCost(), 0);
                const sellSum = list.reduce((s,t) => s + t.sellValue(), 0);
                let html = `<b>${d.icon} ${d.name}</b> — выбрано ${list.length}, на максимуме ${list.length - upg.length} `;
                html += `<button class="btn" id="upg-all-btn" ${upg.length ? '' : 'disabled title="Все на максимуме"'}>Улучшить все (${goldIco(upgCost)})</button>`;
                html += `<button class="btn" id="sell-all-btn" ${list.length ? '' : 'disabled'}>Продать все (+${goldIco(sellSum)})</button>`;
                html += `<button class="btn" id="mass-done-btn">Готово</button>`;
                info.innerHTML = html;
                document.getElementById('upg-all-btn')?.addEventListener('click', (e)=>{ e.stopPropagation();
                    if (!upg.length) return;
                    if (gold < upgCost) { playError(); showToast('Нужно ' + upgCost + ' золота'); return; }
                    gold -= upgCost; upg.forEach(t => t.level++); playUpgrade(); updateSelectedInfo(); saveGame(); });
                document.getElementById('sell-all-btn')?.addEventListener('click', (e)=>{ e.stopPropagation();
                    if (!list.length) return;
                    gold += sellSum; towers = towers.filter(t => t.type !== massSelType); playSell(); updateSelectedInfo(); saveGame(); });
                document.getElementById('mass-done-btn')?.addEventListener('click', (e)=>{ e.stopPropagation(); massSelType = null; updateSelectedInfo(); });
                return;
            }
            if (selectedTower) {
                const t = selectedTower; const d = towerDefs[t.type]; const cfg = t.cfg;
                let html;
                if (t.type === 'buffer') {
                    html = `${d.icon} ${d.name} ур.${t.level} | Бафф: +${Math.round(cfg.auraBuff*100)}% | Радиус: ${cfg.auraRadius} `;
                } else {
                    const dps = (cfg.damage / cfg.cooldown).toFixed(0);
                    html = `${d.icon} ${d.name} ур.${t.level} | Урон:${cfg.damage} | CD:${cfg.cooldown}с | DPS:${dps} `;
                }
                if (t.level < TD_BALANCE.maxLevel) html += `<button class="btn" id="upg-btn">Улучшить (${goldIco(t.upgradeCost())})</button>`;
                else html += `<button class="btn" id="upg-btn" disabled title="Максимальный уровень">Макс. уровень</button>`;
                html += `<button class="btn" id="sell-btn">Продать (${goldIco(t.sellValue())})</button>`;
                html += `<button class="btn" id="mass-btn" title="Выбрать все башни этого типа">Все такие (${towers.filter(x => x.type === t.type).length})</button>`;
                info.innerHTML = html;
                document.getElementById('upg-btn')?.addEventListener('click', (e)=>{ e.stopPropagation(); if (gold >= t.upgradeCost()) { gold -= t.upgradeCost(); t.level++; playUpgrade(); updateSelectedInfo(); saveGame(); } else { playError(); showToast('Недостаточно золота'); } });
                document.getElementById('sell-btn')?.addEventListener('click', (e)=>{ e.stopPropagation(); gold += t.sellValue(); towers = towers.filter(tw => tw !== t); selectedTower = null; info.innerHTML = ''; playSell(); saveGame(); });
                document.getElementById('mass-btn')?.addEventListener('click', (e)=>{ e.stopPropagation(); selectedTower = null; massSelType = t.type; updateSelectedInfo(); });
            } else info.innerHTML = selectedBuildType ? `Строим: ${towerDefs[selectedBuildType].name}` : '';
        }

        // ---------- PAUSE MENU ----------
        function syncPauseMenu() {
            document.getElementById('pm-speed').innerHTML = `<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 4l9 8-9 8z" fill="#c9c2b4"/><path d="M12 4l9 8-9 8z" fill="#c9c2b4"/></svg></span> Скорость: x${gameSpeed}`;
            document.getElementById('pm-sound').innerHTML = soundEnabled ? '<span class="ic ic-gold"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 9v6h4l5 4V5L8 9z" fill="#c9c2b4"/><path d="M16 9a4 4 0 010 6" fill="none" stroke="#ffcf7a" stroke-width="2" stroke-linecap="round"/><path d="M18.5 6.5a8 8 0 010 11" fill="none" stroke="#ffcf7a" stroke-width="2" stroke-linecap="round"/></svg></span> Звук: вкл' : '<span class="ic ic-dim"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 9v6h4l5 4V5L8 9z" fill="#c9c2b4"/><path d="M16 9l6 6M22 9l-6 6" stroke="#ff5a4a" stroke-width="2.2" stroke-linecap="round"/></svg></span> Звук: выкл';
            document.getElementById('pm-auto').innerHTML = autoStart ? '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M6 12a6 6 0 0110.5-4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M17 4v4h-4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M18 12a6 6 0 01-10.5 4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M7 20v-4h4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/></svg></span> Авто-волна: вкл' : '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M6 12a6 6 0 0110.5-4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M17 4v4h-4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M18 12a6 6 0 01-10.5 4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M7 20v-4h4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/></svg></span> Авто-волна: выкл';
            document.getElementById('pm-hpnum').innerHTML = hpNumBtnLabel(showHpNumbers);
        }
        function setPaused(v) {
            if (gameOver || victory) return;
            paused = v;
            document.getElementById('pause-btn').innerHTML = pauseBtnLabel(paused);
            document.getElementById('pause-overlay').style.display = paused ? 'flex' : 'none';
            if (paused) syncPauseMenu();
        }
        document.getElementById('pm-resume').onclick = () => setPaused(false);
        // кнопка скорости крутит цикл из TD_CONFIG.timing.speeds (1→2→3→1)
        function nextSpeed() { const s = CFG.timing.speeds; return s[(s.indexOf(gameSpeed) + 1) % s.length]; }
        document.getElementById('pm-speed').onclick = () => {
            gameSpeed = nextSpeed();
            document.getElementById('speed-btn').innerHTML = `<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 4l9 8-9 8z" fill="#c9c2b4"/><path d="M12 4l9 8-9 8z" fill="#c9c2b4"/></svg></span> x${gameSpeed}`;
            syncPauseMenu();
            saveGame();
        };
        document.getElementById('pm-sound').onclick = () => {
            soundEnabled = !soundEnabled;
            TDAudio.setEnabled(soundEnabled);
            document.getElementById('sound-btn').innerHTML = soundBtnLabel();
            saveGame(); syncPauseMenu();
        };
        document.getElementById('pm-auto').onclick = () => {
            autoStart = !autoStart;
            document.getElementById('auto-btn').innerHTML = autoBtnLabel(autoStart);
            saveGame(); syncPauseMenu();
        };
        document.getElementById('pm-hpnum').onclick = () => setHpNumbers(!showHpNumbers);
        document.getElementById('hp-num-btn').onclick = () => setHpNumbers(!showHpNumbers);
        document.getElementById('pm-restart').onclick = () => resetGame();
        // бейдж сборки в меню паузы: версия из ?v= game.js — виден, устарел ли кэш
        document.getElementById('build-tag').textContent = 'сборка ' + BUILD;

        // выбор карты: кнопки строятся из реестра TD_MAPS (новые карты подхватятся сами),
        // клик — сейв выбора и перезагрузка страницы
        const mapBox = document.getElementById('map-select');
        if (mapBox) {
            Object.keys(MAP_LIST).forEach(k => {
                const b = document.createElement('button');
                b.className = 'btn map-btn';
                b.textContent = MAP_LIST[k].name;
                if (k === MAP_KEY) b.classList.add('active');
                // переключение в бою: сначала сейвим текущую карту (её прогресс
                // обособлен в td_save_<текущая>), затем грузим выбранную
                b.onclick = () => { if (k !== MAP_KEY) { try { saveGame(); } catch (e) {} localStorage.setItem('td_map', k); location.reload(); } };
                mapBox.appendChild(b);
            });
        }

        document.getElementById('pause-btn').onclick = ()=>{ setPaused(!paused); };
        document.getElementById('speed-btn').onclick = ()=>{ gameSpeed = nextSpeed(); document.getElementById('speed-btn').innerHTML = speedBtnLabel(); saveGame(); };
        document.getElementById('auto-btn').onclick = ()=>{ autoStart = !autoStart; const ab = document.getElementById('auto-btn'); ab.innerHTML = autoBtnLabel(autoStart); ab.classList.toggle('is-off', !autoStart); saveGame(); };
        // мультиборд сворачивается галочкой в заголовке (и кликом по любому
        // заголовку): на телефоне список убитых съедал полэкрана, в портрете он
        // ещё и схлопывал контейнер поля по своей ширине; тумблер для всех режимов
        {
            const mbCheck = document.getElementById('mb-check');
            const syncMB = () => {
                document.getElementById('multiboard').classList.toggle('collapsed', !mbCheck.checked);
                resize(); // высота клипа зависит от высоты мультиборда — пересчитать
            };
            mbCheck.addEventListener('change', syncMB);
            document.querySelectorAll('#multiboard h3').forEach(h => h.addEventListener('click', (e) => {
                if (e.target.closest('label.mb-toggle')) return; // клик по галочке обрабатывается change'ем
                mbCheck.checked = !mbCheck.checked; syncMB();
            }));
        }
        document.getElementById('lightning-btn').onclick = castLightning;
        document.getElementById('frost-btn').onclick = castFrost;
        document.getElementById('fire-rain-btn').onclick = castFireRain;
        document.getElementById('start-wave-btn').onclick = startWave;
        document.getElementById('restart-btn').onclick = resetGame;
        document.getElementById('restart-overlay-btn').onclick = resetGame;

        // ---------- ПОЛНЫЙ ЭКРАН ----------
        // Кнопка «Развернуть»: Fullscreen API с webkit-фолбэком (Safari), попытка
        // ландшафтной ориентации на мобильных. Где API нет (iPhone Safari) — кнопка скрыта.
        const fsBtn = document.getElementById('fs-btn');
        const fsRoot = document.documentElement;
        function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
        function fsBtnLabel(on) {
            const svg = on
                ? '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="#c9c2b4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'
                : '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="#c9c2b4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
            return svg + ' <span class="bname">' + (on ? 'Свернуть' : 'Развернуть') + '</span>';
        }
        function fsSyncBtn() {
            if (!fsBtn) return;
            const on = !!fsElement();
            fsBtn.innerHTML = fsBtnLabel(on);
            fsBtn.title = on ? 'Выйти из полного экрана' : 'На весь экран';
        }
        function fsTryLockLandscape() {
            try { const so = window.screen && screen.orientation; if (so && so.lock) so.lock('landscape').catch(()=>{}); } catch(e) {}
        }
        function fsToggle() {
            if (fsElement()) {
                const exit = document.exitFullscreen || document.webkitExitFullscreen;
                if (exit) { try { const p = exit.call(document); if (p && p.catch) p.catch(()=>{}); } catch(e) {} }
                return;
            }
            const req = fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen;
            if (!req) return;
            let p = null;
            try { p = req.call(fsRoot); } catch(e) { return; }
            Promise.resolve(p).then(() => { fsTryLockLandscape(); resize(); }).catch(()=>{});
        }
        if (fsBtn) {
            if (!(fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen)) {
                fsBtn.style.display = 'none'; // API нет — кнопка не нужна
            } else {
                fsBtn.onclick = fsToggle;
                document.addEventListener('fullscreenchange', () => { fsSyncBtn(); resize(); });
                document.addEventListener('webkitfullscreenchange', () => { fsSyncBtn(); resize(); });
                fsSyncBtn();
            }
        }

        // ---------- ПОВОРОТ ЭКРАНА (мобильные) ----------
        // Портрет на телефоне: поле 1792x1008 умещается в ладонь — предлагаем повернуть.
        // «Играть так» убирает подсказку до перезагрузки страницы.
        const rotateOverlay = document.getElementById('rotate-overlay');
        let rotateDismissed = false;
        try { rotateDismissed = localStorage.getItem('td_rotate_dismissed') === '1'; } catch(e) {} // выбор «играть в портрете» переживает перезагрузку
        const portraitQuery = window.matchMedia('(orientation: portrait)');
        function checkOrientation() {
            if (!rotateOverlay) return;
            const show = portraitQuery.matches && window.innerWidth < CFG.view.portraitPx && !rotateDismissed;
            rotateOverlay.style.display = show ? 'flex' : 'none';
        }
        if (rotateOverlay) {
            document.getElementById('rotate-dismiss').onclick = () => { rotateDismissed = true; try { localStorage.setItem('td_rotate_dismissed', '1'); } catch(e) {} checkOrientation(); };
            if (portraitQuery.addEventListener) portraitQuery.addEventListener('change', checkOrientation);
            window.addEventListener('resize', checkOrientation);
            checkOrientation();
        }

        function showEndStats() {
            const mm = String(Math.floor(totalPlayTime/60)).padStart(2,'0');
            const ss = String(Math.floor(totalPlayTime%60)).padStart(2,'0');
            const score = stats.enemiesKilled*10 + stats.wavesCompleted*500 + Math.max(0,lives)*100;
            document.getElementById('overlay-stats').innerHTML =
                `<div class="stat-line"><span>Время игры</span><b>${mm}:${ss}</b></div>` +
                `<div class="stat-line"><span>Счёт</span><b>${score.toLocaleString('ru-RU')}</b></div>` +
                `<div class="stat-line"><span>Волн пройдено</span><b>${stats.wavesCompleted} / ${waves.length}</b></div>` +
                `<div class="stat-line"><span>Врагов убито</span><b>${stats.enemiesKilled.toLocaleString('ru-RU')}</b></div>` +
                `<div class="stat-line"><span>Жизней сохранено</span><b>${Math.max(0,lives)} / ${TD_BALANCE.start.lives}</b></div>`;
        }
        function speedBtnLabel() {
            return `<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 4l9 8-9 8z" fill="#c9c2b4"/><path d="M12 4l9 8-9 8z" fill="#c9c2b4"/></svg></span> x${gameSpeed}`;
        }
        function autoBtnLabel(on) {
            return '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M6 12a6 6 0 0110.5-4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M17 4v4h-4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M18 12a6 6 0 01-10.5 4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/><path d="M7 20v-4h4" fill="none" stroke="#c9c2b4" stroke-width="2.4" stroke-linecap="round"/></svg></span> <span class="bname">Авто:</span> <span class="bval">' + (on ? 'вкл' : 'выкл') + '</span>';
        }
        function hpNumBtnLabel(on) {
            const eye = on
                ? '<span class="ic ic-gold"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" fill="none" stroke="#ffcf7a" stroke-width="2"/><circle cx="12" cy="12" r="2.6" fill="#ffcf7a"/></svg></span>'
                : '<span class="ic ic-dim"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" fill="none" stroke="#c9c2b4" stroke-width="2"/><path d="M4 4l16 16" stroke="#ff5a4a" stroke-width="2.2" stroke-linecap="round"/></svg></span>';
            return eye + ' <span class="bname">Цифры:</span> <span class="bval">' + (on ? 'вкл' : 'выкл') + '</span>';
        }
        function setHpNumbers(v) {
            showHpNumbers = v;
            try { localStorage.setItem('td_hp_numbers_' + MAP_KEY, v ? '1' : '0'); } catch(e) {}
            const top = document.getElementById('hp-num-btn');
            if (top) { top.innerHTML = hpNumBtnLabel(v); top.classList.toggle('is-off', !v); }
            const pm = document.getElementById('pm-hpnum');
            if (pm) pm.innerHTML = hpNumBtnLabel(v);
        }
        function pauseBtnLabel(isPaused) {
            return isPaused
                ? '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M7 4l13 8-13 8z" fill="#c9c2b4"/></svg></span> <span class="bname">Играть</span>'
                : '<span class="ic"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><rect x="5" y="5" width="4.5" height="14" rx="1" fill="#c9c2b4"/><rect x="14.5" y="5" width="4.5" height="14" rx="1" fill="#c9c2b4"/></svg></span> <span class="bname">Пауза</span>';
        }
        function soundBtnLabel() {
            return soundEnabled
                ? '<span class="ic ic-gold"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 9v6h4l5 4V5L8 9z" fill="#c9c2b4"/><path d="M16 9a4 4 0 010 6" fill="none" stroke="#ffcf7a" stroke-width="2" stroke-linecap="round"/><path d="M18.5 6.5a8 8 0 010 11" fill="none" stroke="#ffcf7a" stroke-width="2" stroke-linecap="round"/></svg></span> <span class="bname">Звук</span>'
                : '<span class="ic ic-dim"><svg class="sicon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 9v6h4l5 4V5L8 9z" fill="#c9c2b4"/><path d="M16 9l6 6M22 9l-6 6" stroke="#ff5a4a" stroke-width="2.2" stroke-linecap="round"/></svg></span> <span class="bname">Звук</span>';
        }
        function setVolume(v) {
            volume = Math.max(0, Math.min(1, v));
            const sl = document.getElementById('volume-slider');
            if (+sl.value !== Math.round(volume*100)) sl.value = Math.round(volume*100);
            TDAudio.setVolume(volume);
            if ((volume <= 0.001) === soundEnabled) {
                soundEnabled = !(volume <= 0.001);
                TDAudio.setEnabled(soundEnabled);
                document.getElementById('sound-btn').innerHTML = soundBtnLabel();
            }
        }
        document.getElementById('volume-slider').addEventListener('input', (e) => { setVolume(e.target.value/100); saveGame(); });
        setVolume(volume); // слайдер из конфига при старте: value=80 в HTML — только до JS, иначе рассинхрон при правке defaultVolume
        // канва НЕ запускает загрузку веб-шрифтов сама — подталкиваем веса,
        // которые рисуем на канве (в DOM они стоят только фолбэком и не грузятся)
        document.fonts.load("800 16px 'Grenze Gotisch'"); // цифры наград (bold)
        document.fonts.load("600 30px 'Grenze Gotisch'"); // подпись баннера мода
        document.getElementById('sound-btn').onclick = ()=>{ soundEnabled = !soundEnabled; TDAudio.setEnabled(soundEnabled); document.getElementById('sound-btn').innerHTML = soundBtnLabel(); saveGame(); };

        // Звук клика для всех кнопок интерфейса
        document.querySelectorAll('.btn, .tower-btn').forEach(b => b.addEventListener('click', () => playClick()));
        // динамические кнопки инфо-панели (улучшить/продать/массовый режим) создаются
        // после этой обвязки — звук им доставляется делегированием
        document.getElementById('selected-info').addEventListener('click', (e) => { if (e.target.closest('.btn')) playClick(); });
        // битая иконка в килл-листе (нет файла спрайта) → эмодзи существа вместо пустышки
        document.getElementById('kill-list').addEventListener('error', (e) => {
            const im = e.target;
            if (im.tagName === 'IMG' && im.dataset.emoji) {
                const s = document.createElement('span');
                s.className = 'kill-icon kill-emoji';
                s.textContent = im.dataset.emoji;
                im.replaceWith(s);
            }
        }, true);

        document.addEventListener('keydown', (e) => {
            // раскладка — в TD_CONFIG.keys (Escape/пробел, U='г' и R='к' на ЙЦУКЕН)
            if (CFG.keys.pause.includes(e.key)) {
                if (selectedBuildType) {
                    selectedBuildType = null;
                    document.querySelectorAll('.tower-btn').forEach(b => b.classList.remove('active'));
                    updateSelectedInfo();
                } else if (!gameOver && !victory) {
                    setPaused(!paused);
                }
            }
            if (CFG.keys.upgrade.includes(e.key) && !paused && selectedTower && selectedTower.level < TD_BALANCE.maxLevel) {
                if (gold >= selectedTower.upgradeCost()) {
                    gold -= selectedTower.upgradeCost();
                    selectedTower.level++;
                    playUpgrade();
                    updateSelectedInfo();
                    saveGame();
                } else {
                    playError();
                    showToast('Недостаточно золота');
                }
            }
            if (CFG.keys.wave.includes(e.key) && !waveActive && !gameOver && !victory) {
                e.preventDefault();
                startWave();
            }
            // рестарт — только после победы/поражения
            if (CFG.keys.restart.includes(e.key) && (gameOver || victory)) {
                resetGame();
            }
        });

        canvas.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (selectedBuildType) {
                selectedBuildType = null;
                document.querySelectorAll('.tower-btn').forEach(b => b.classList.remove('active'));
                updateSelectedInfo();
            }
        });

        canvas.addEventListener('click', function audioInit() {
            initAudio();
            canvas.removeEventListener('click', audioInit);
        });

        canvas.addEventListener('click', (e) => {
            if (paused || gameOver || victory) return;
            if (performance.now() < suppressClickUntil) return; // это был жест панорамы/зума, не тап
            const rect = canvas.getBoundingClientRect();
            const scaleX = VW / rect.width, scaleY = VH / rect.height;
            const mx = (e.clientX - rect.left) * scaleX, my = (e.clientY - rect.top) * scaleY;
            const col = Math.floor(mx / CELL), row = Math.floor(my / CELL);
            if (col<0||col>=COLS||row<0||row>=ROWS) return;
            const clicked = towers.find(t=>t.col===col && t.row===row);
            if (clicked) { selectedTower = clicked; selectedBuildType = null; document.querySelectorAll('.tower-btn').forEach(b => b.classList.remove('active')); updateSelectedInfo(); return; }
            if (selectedBuildType) {
                if (pathSet.has(`${col},${row}`)) { playError(); showToast('Нельзя строить на дороге'); return; }
                if (towers.some(t=>t.col===col && t.row===row)) { playError(); showToast('Клетка занята'); return; }
                const cost = towerDefs[selectedBuildType].cost;
                if (gold < cost) { playError(); showToast('Мало золота'); return; }
                gold -= cost; towers.push(new Tower(col, row, selectedBuildType)); playBuild(); stats.towersBuilt++; saveGame();
                selectedBuildType = null; document.querySelectorAll('.tower-btn').forEach(b => b.classList.remove('active')); selectedTower = null; updateSelectedInfo();
                return;
            }
            selectedTower = null; updateSelectedInfo();
        });

        // pointer-события вместо mousemove: работают и для тача — подсветка клетки
        // и призрак постройки видны на мобильных, до тапа
        function canvasHoverFromEvent(e) {
            const rect = canvas.getBoundingClientRect();
            const scaleX = VW / rect.width, scaleY = VH / rect.height;
            const mx = (e.clientX - rect.left) * scaleX, my = (e.clientY - rect.top) * scaleY;
            hoverCol = Math.floor(mx / CELL);
            hoverRow = Math.floor(my / CELL);
        }
        canvas.addEventListener('pointermove', canvasHoverFromEvent);
        canvas.addEventListener('pointerdown', canvasHoverFromEvent); // на таче мыши нет — клетка подсвечивается с первого касания
        canvas.addEventListener('mouseleave', () => { hoverCol = -1; hoverRow = -1; });

        // Отрисовка
        function drawScene(now) {
            const TH = TD_THEME.terrain;
            // трансформ = буфер/логика (resize ставит буфер VW*scale*q, а не VW*DPR —
            // старый setTransform(DPR) рисовал 1:1 в маленький буфер и обрезал карту на малых окнах)
            ctx.setTransform(canvas.width / VW, 0, 0, canvas.height / VH, 0, 0);
            ctx.clearRect(0,0,VW,VH);
            ctx.save();
            if (screenShake > 0) {
                const shakeX = (Math.random() - 0.5) * screenShake * CFG.timing.shakeAmp;
                const shakeY = (Math.random() - 0.5) * screenShake * CFG.timing.shakeAmp;
                ctx.translate(shakeX, shakeY);
            }
            for (let row=0; row<ROWS; row++) for (let col=0; col<COLS; col++) {
                ctx.fillStyle = ((col+row)%2===0) ? TH.checker0 : TH.checker1;
                ctx.fillRect(col*CELL, row*CELL, CELL, CELL);
                // изнанка клетки — детерминирована координатами, мерцать не может.
                // Набор видов — на тему: TH.flaws (4 слота по порогам v ~23%/16%/12%/12%,
                // остальное — чистая шахматка); citadel — эталонный набор мох/проплешина/
                // трещины/камешки, winter — сугроб/наст/ледяная трещина/льдинки,
                // necro — лужа/кости/корни/череп (DESIGN.md §8, техдолг №6)
                const h = ((col*73856093) ^ (row*19349663)) >>> 0;
                const v = h % 97;
                const x0 = col*CELL, y0 = row*CELL;
                const kind = v < 62 ? TH.flaws[v < 22 ? 0 : v < 38 ? 1 : v < 50 ? 2 : 3] : null;
                if (kind === 'moss') {
                    ctx.fillStyle = TH.moss;
                    ctx.beginPath(); ctx.ellipse(x0 + (h>>3)%40 + 8, y0 + (h>>5)%40 + 8, 10 + (h>>7)%8, 6 + (h>>9)%6, (h%628)/100, 0, 2*Math.PI); ctx.fill();
                } else if (kind === 'patch') { // проплешина сырой земли
                    ctx.fillStyle = TH.patch;
                    ctx.beginPath(); ctx.ellipse(x0 + (h>>3)%40 + 8, y0 + (h>>5)%40 + 8, 12 + (h>>7)%7, 8 + (h>>9)%5, (h%628)/100, 0, 2*Math.PI); ctx.fill();
                } else if (kind === 'crack') { // трещины
                    ctx.strokeStyle = TH.crack; ctx.lineWidth = 1;
                    const cx = x0 + 12 + (h>>3)%32, cy = y0 + 10 + (h>>5)%32;
                    ctx.beginPath(); ctx.moveTo(cx - 10, cy - 4); ctx.lineTo(cx, cy); ctx.lineTo(cx - 2, cy + 8); ctx.moveTo(cx, cy); ctx.lineTo(cx + 11, cy + 2); ctx.stroke();
                } else if (kind === 'pebble') { // камешки
                    ctx.fillStyle = TH.pebble;
                    for (let k=0;k<3;k++){ const px = x0 + 6 + ((h>>(k*5))%44), py = y0 + 6 + ((h>>(k*5+2))%44); ctx.beginPath(); ctx.ellipse(px, py, 1.6, 1.1, 0, 0, 2*Math.PI); ctx.fill(); }
                } else if (kind === 'drift') { // сугроб: два эллипса + блик наста
                    const dx = x0 + 8 + (h>>3)%36, dy = y0 + 10 + (h>>5)%34;
                    ctx.fillStyle = TH.moss;
                    ctx.beginPath(); ctx.ellipse(dx, dy, 14 + (h>>7)%6, 8 + (h>>9)%4, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.beginPath(); ctx.ellipse(dx - 6, dy + 3, 8, 5, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle = TH.pebble;
                    ctx.beginPath(); ctx.ellipse(dx - 3, dy - 4, 7, 3.5, 0, 0, 2*Math.PI); ctx.fill();
                } else if (kind === 'crust') { // наст: тёмный промерзающий прогал
                    ctx.fillStyle = TH.patch;
                    ctx.beginPath(); ctx.ellipse(x0 + 8 + (h>>3)%38, y0 + 8 + (h>>5)%38, 13 + (h>>7)%6, 9 + (h>>9)%4, (h%628)/100, 0, 2*Math.PI); ctx.fill();
                } else if (kind === 'iceCrack') { // ледяная трещина-веер
                    ctx.strokeStyle = TH.crack; ctx.lineWidth = 1;
                    const cx = x0 + 14 + (h>>3)%28, cy = y0 + 12 + (h>>5)%28;
                    ctx.beginPath();
                    ctx.moveTo(cx, cy); ctx.lineTo(cx - 11, cy - 6);
                    ctx.moveTo(cx, cy); ctx.lineTo(cx + 10, cy - 8);
                    ctx.moveTo(cx, cy); ctx.lineTo(cx + 3, cy + 11);
                    ctx.stroke();
                } else if (kind === 'ice') { // льдинки: пара треугольников с тёмной гранью
                    const ix = x0 + 8 + (h>>3)%36, iy = y0 + 10 + (h>>5)%36;
                    ctx.fillStyle = TH.pebble;
                    ctx.beginPath(); ctx.moveTo(ix, iy - 6); ctx.lineTo(ix + 4, iy); ctx.lineTo(ix - 4, iy); ctx.closePath(); ctx.fill();
                    ctx.beginPath(); ctx.moveTo(ix + 7, iy - 3); ctx.lineTo(ix + 10, iy + 3); ctx.lineTo(ix + 4, iy + 3); ctx.closePath(); ctx.fill();
                    ctx.fillStyle = TH.patch;
                    ctx.beginPath(); ctx.moveTo(ix, iy - 6); ctx.lineTo(ix, iy); ctx.lineTo(ix - 4, iy); ctx.closePath(); ctx.fill();
                } else if (kind === 'puddle') { // болотная лужа с пузырями
                    const px0 = x0 + 8 + (h>>3)%36, py0 = y0 + 10 + (h>>5)%34;
                    ctx.fillStyle = TH.moss;
                    ctx.beginPath(); ctx.ellipse(px0, py0, 13 + (h>>7)%5, 8 + (h>>9)%4, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle = TH.pebble;
                    ctx.beginPath(); ctx.ellipse(px0 + 4, py0 - 2, 2, 1.3, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.beginPath(); ctx.ellipse(px0 - 5, py0 + 3, 1.5, 1, 0, 0, 2*Math.PI); ctx.fill();
                } else if (kind === 'bones') { // костяная россыпь
                    ctx.strokeStyle = TH.bone; ctx.lineWidth = 2; ctx.lineCap = 'round';
                    const bx = x0 + 10 + (h>>3)%30, by = y0 + 10 + (h>>5)%30;
                    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + 9, by + 4); ctx.moveTo(bx + 3, by + 8); ctx.lineTo(bx + 10, by + 10); ctx.stroke();
                    ctx.fillStyle = TH.bone2;
                    ctx.beginPath(); ctx.arc(bx, by, 1.8, 0, 2*Math.PI); ctx.fill();
                    ctx.beginPath(); ctx.arc(bx + 10, by + 10, 1.8, 0, 2*Math.PI); ctx.fill();
                } else if (kind === 'roots') { // гнилые корни
                    ctx.strokeStyle = TH.crack; ctx.lineWidth = 1.2;
                    const rx = x0 + 12 + (h>>3)%28, ry = y0 + 12 + (h>>5)%28;
                    ctx.beginPath(); ctx.moveTo(rx - 8, ry - 5); ctx.quadraticCurveTo(rx, ry - 2, rx + 3, ry + 6); ctx.moveTo(rx + 3, ry + 6); ctx.quadraticCurveTo(rx + 8, ry + 10, rx + 12, ry + 9); ctx.stroke();
                } else if (kind === 'skull') { // череп-стела
                    const sx0 = x0 + 12 + (h>>3)%30, sy0 = y0 + 12 + (h>>5)%30;
                    ctx.fillStyle = TH.bone2;
                    ctx.beginPath(); ctx.arc(sx0, sy0, 3.2, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle = TH.boneEye;
                    ctx.beginPath(); ctx.arc(sx0 - 1.2, sy0 - 0.5, 0.9, 0, 2*Math.PI); ctx.fill();
                    ctx.beginPath(); ctx.arc(sx0 + 1.2, sy0 - 0.5, 0.9, 0, 2*Math.PI); ctx.fill();
                }
            }
            decorations.forEach(d => {
                const x = d.col*CELL+CELL/2 + d.ox, y = d.row*CELL+CELL/2 + d.oy;
                const s = d.s;
                ctx.save(); ctx.shadowColor='black'; ctx.shadowBlur=6;
                if (d.type==='tree') {
                    if (TH.treeStyle === 'spruce') { // ель в инее (winter, DESIGN.md §8)
                        ctx.fillStyle = TH.treeTrunk; ctx.fillRect(x - 1.5*s, y - 6*s, 3*s, 6*s);
                        ctx.fillStyle = TH.treeLeaves;
                        for (let tier = 0; tier < 3; tier++) { const tw = (8 - tier*2)*s, ty = y - 4*s - tier*7*s;
                            ctx.beginPath(); ctx.moveTo(x, ty - 8*s); ctx.lineTo(x + tw, ty); ctx.lineTo(x - tw, ty); ctx.closePath(); ctx.fill(); }
                        if (TH.treeSnow) { ctx.fillStyle = TH.treeSnow;
                            ctx.beginPath(); ctx.moveTo(x, y - 20*s); ctx.lineTo(x + 4*s, y - 15*s); ctx.lineTo(x - 4*s, y - 15*s); ctx.closePath(); ctx.fill(); }
                    } else { // мёртвое корявое дерево
                    const lean = (d.hue - 0.5) * 1.1;
                    ctx.strokeStyle = TH.treeTrunk; ctx.lineCap = 'round';
                    ctx.lineWidth = 5*s;
                    ctx.beginPath(); ctx.moveTo(x, y+3); ctx.quadraticCurveTo(x + 6*s*lean, y - 8*s, x + 10*s*lean, y - 15*s); ctx.stroke();
                    ctx.lineWidth = 2*s;
                    ctx.beginPath();
                    ctx.moveTo(x + 5*s*lean, y - 8*s); ctx.lineTo(x + (12+4*d.hue)*s, y - 15*s);
                    ctx.moveTo(x + 4*s*lean, y - 11*s); ctx.lineTo(x - (8+3*d.hue)*s, y - 18*s);
                    ctx.stroke();
                    ctx.fillStyle = TH.treeLeaves; // редкая тёмная листва
                    ctx.beginPath(); ctx.arc(x + 10*s*lean, y - 16*s, 4.5*s, 0, 2*Math.PI); ctx.fill();
                    } } else if (d.type==='bush') { // сухой колючий куст
                    ctx.strokeStyle = TH.bushStroke; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
                    for (let b=0;b<5;b++){ const a = -0.4 - b*0.55 + d.hue; ctx.beginPath(); ctx.moveTo(x, y+2); ctx.lineTo(x + Math.cos(a)*8*s, y + Math.sin(a)*9*s); ctx.stroke(); }
                    ctx.fillStyle = TH.bushFill;
                    ctx.beginPath(); ctx.ellipse(x, y, 6*s, 4*s, 0, 0, 2*Math.PI); ctx.fill();
                } else if (d.type==='rock') {
                    ctx.fillStyle=TH.rock;
                    ctx.beginPath(); ctx.ellipse(x, y+2, 8*s, 6*s, d.hue, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle=TH.rockShade;
                    ctx.beginPath(); ctx.ellipse(x+2.5*s, y+3.5, 5*s, 3.5*s, d.hue, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle=TH.rockMoss; // мох на камне
                    ctx.beginPath(); ctx.ellipse(x-3*s, y-1, 3.2*s, 2*s, d.hue, 0, 2*Math.PI); ctx.fill();
                } else if (d.type==='grave') { // покосившееся надгробие
                    ctx.translate(x, y); ctx.rotate((d.hue-0.5)*0.16);
                    ctx.fillStyle=TH.graveHill; // холмик
                    ctx.beginPath(); ctx.ellipse(0, 5, 10*s, 3.5*s, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle=TH.grave;
                    ctx.beginPath(); ctx.moveTo(-5*s, 5); ctx.lineTo(-5*s, -7*s); ctx.arc(0, -7*s, 5*s, Math.PI, 0); ctx.lineTo(5*s, 5); ctx.closePath(); ctx.fill();
                    ctx.fillStyle=TH.graveShade; // тень грани
                    ctx.fillRect(3*s, -10*s, 2.5*s, 15*s);
                    ctx.strokeStyle=TH.graveLine; ctx.lineWidth=1.4; // выгравированный крест
                    ctx.beginPath(); ctx.moveTo(0, -10*s); ctx.lineTo(0, -3*s); ctx.moveTo(-2*s, -8*s); ctx.lineTo(2*s, -8*s); ctx.stroke();
                } else if (d.type==='spike') { // чёрный обелиск с тусклой руной
                    ctx.translate(x, y); ctx.rotate((d.hue-0.5)*0.2);
                    ctx.fillStyle=TH.spike;
                    ctx.beginPath(); ctx.moveTo(0, -16*s); ctx.lineTo(4*s, 4); ctx.lineTo(-4*s, 4); ctx.closePath(); ctx.fill();
                    ctx.fillStyle=TH.spikeFace;
                    ctx.beginPath(); ctx.moveTo(0, -16*s); ctx.lineTo(1.2*s, 3); ctx.lineTo(-1*s, 3); ctx.closePath(); ctx.fill();
                    ctx.strokeStyle = `rgba(${TH.spikeRune},${0.35 + 0.25*Math.sin(now*0.003 + d.hue*9)})`;
                    ctx.lineWidth = 1.2;
                    ctx.beginPath(); ctx.moveTo(-1.5*s, -6*s); ctx.lineTo(1.5*s, -4*s); ctx.moveTo(0, -8*s); ctx.lineTo(0, -2*s); ctx.stroke();
                } else { // череп и кости, полузанесённые землёй
                    const sx = x + 2*s, sy = y - 2*s;
                    ctx.strokeStyle=TH.bone2; ctx.lineWidth=1.8*s; ctx.lineCap='round';
                    ctx.beginPath(); ctx.moveTo(sx-8*s, sy+4*s); ctx.lineTo(sx+1*s, sy+1*s);
                    ctx.moveTo(sx-6*s, sy-2*s); ctx.lineTo(sx+8*s, sy+3*s); ctx.stroke();
                    ctx.fillStyle=TH.bone;
                    ctx.beginPath(); ctx.arc(sx+3*s, sy-3*s, 3.8*s, 0, 2*Math.PI); ctx.fill();
                    ctx.fillRect(sx, sy-2*s, 6.4*s, 3*s);
                    ctx.fillStyle=TH.boneEye;
                    ctx.fillRect(sx+1.4*s, sy-4*s, 1.4*s, 1.6*s); ctx.fillRect(sx+4.2*s, sy-4*s, 1.4*s, 1.6*s);
                    ctx.fillStyle=TH.boneFill; // занесло землёй
                    ctx.beginPath(); ctx.ellipse(x, y+4*s, 9*s, 2.6*s, 0, 0, 2*Math.PI); ctx.fill();
                }
                ctx.restore();
            });
            // --- Пятна крови: следы боёв, под всеми сущностями ---
            decals.forEach(d => {
                const a = Math.min(1, d.timer / d.maxTimer * 1.5) * 0.75;
                ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.rot);
                ctx.fillStyle = `rgba(${TH.blood},${a})`;
                ctx.beginPath(); ctx.ellipse(0, 0, d.r, d.r*0.62, 0, 0, 2*Math.PI); ctx.fill();
                ctx.fillStyle = `rgba(${TH.bloodDark},${a})`;
                for (let i=0;i<4;i++){ const an = d.seed*6 + i*1.7; ctx.beginPath(); ctx.ellipse(Math.cos(an)*d.r*0.9, Math.sin(an)*d.r*0.5, d.r*0.32, d.r*0.2, an, 0, 2*Math.PI); ctx.fill(); }
                ctx.restore();
            });
            // Факелы-декорации: столб, чаша, живое пламя
            torches.forEach(t => {
                const flicker = 0.75 + 0.25 * Math.sin(now * 0.006 + t.offset);
                const sway = Math.sin(now * 0.004 + t.offset) * 1.5;
                const fy = t.y - t.h; // верх столба
                // тень столба
                ctx.fillStyle = 'rgba(0,0,0,0.35)';
                ctx.beginPath(); ctx.ellipse(t.x + 3, t.y + 2, 7, 3, 0, 0, 2*Math.PI); ctx.fill();
                // деревянный столб
                ctx.fillStyle = TH.torchPole; ctx.fillRect(t.x - 2.5, fy, 5, t.h);
                ctx.fillStyle = TH.torchPoleDark; ctx.fillRect(t.x + 0.5, fy, 2, t.h);
                // металлическая чаша
                ctx.fillStyle = TH.torchBowl;
                ctx.beginPath(); ctx.ellipse(t.x, fy, 9, 4.5, 0, 0, 2*Math.PI); ctx.fill();
                ctx.fillStyle = TH.torchBowl2;
                ctx.beginPath(); ctx.ellipse(t.x, fy - 2, 8, 3.5, 0, 0, 2*Math.PI); ctx.fill();
                // пламя (день — скромное, ночью разгорается в блоке света ниже)
                const fr = 6 * flicker;
                const fg = ctx.createRadialGradient(t.x + sway, fy - 8, 1, t.x + sway, fy - 8, fr*2.4);
                fg.addColorStop(0, TH.flameCore);
                fg.addColorStop(0.45, TH.flameMid);
                fg.addColorStop(1, TH.flameEdge);
                ctx.fillStyle = fg;
                ctx.beginPath(); ctx.arc(t.x + sway, fy - 8, fr*2.4, 0, 2*Math.PI); ctx.fill();
                ctx.fillStyle = `rgba(${TH.flameGlow},${0.85*flicker})`;
                ctx.beginPath(); ctx.arc(t.x + sway*0.6, fy - 7, fr*0.55, 0, 2*Math.PI); ctx.fill();
                // искры
                if (Math.random() < 0.06) particles.push({x: t.x + sway, y: fy - 10, vx: (Math.random()-0.5)*14, vy: -26 - Math.random()*20, life: 0.7 + Math.random()*0.5, color: TH.spark});
            });
            pathSet.forEach(c => { const [col,row] = c.split(',').map(Number); ctx.fillStyle=TH.road0; ctx.fillRect(col*CELL+2, row*CELL+2, CELL-4, CELL-4); ctx.fillStyle=TH.road1; ctx.fillRect(col*CELL+4, row*CELL+4, CELL-8, CELL-8); });
            ctx.strokeStyle=TH.roadLine; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(pathPoints[0].x, pathPoints[0].y); for (let i=1;i<pathPoints.length;i++) ctx.lineTo(pathPoints[i].x, pathPoints[i].y); ctx.stroke();
            const end = pathPoints[pathPoints.length-1];
            const prev = pathPoints[pathPoints.length-2];
            const gateAng = Math.atan2(end.y-prev.y, end.x-prev.x);
            const portalPulse = 0.5 + 0.5 * Math.sin(now * 0.004);
            ctx.save();
            ctx.translate(end.x, end.y); ctx.rotate(gateAng);
            // каменные врата
            ctx.fillStyle=TH.gateStone0;
            ctx.fillRect(-10, -26, 12, 52);
            ctx.fillStyle=TH.gateStone1;
            ctx.fillRect(-12, -30, 16, 8); ctx.fillRect(-12, 22, 16, 8);
            // вьющийся тёмный портал
            const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
            grad.addColorStop(0, `rgba(${TH.gatePortal},${0.75 + portalPulse*0.25})`);
            grad.addColorStop(0.6, `rgba(${TH.gatePortal2},${0.5 + portalPulse*0.2})`);
            grad.addColorStop(1, TH.gatePortalEdge);
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(0, 0, 22, 0, 2*Math.PI); ctx.fill();
            ctx.strokeStyle = `rgba(${TH.gateRing},${0.4 + portalPulse*0.4})`;
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(0, 0, 14 + portalPulse*3, 0, 2*Math.PI); ctx.stroke();
            ctx.restore();
            // --- Врата спавна: красное пекло там, откуда выходят враги ---
            const st = pathPoints[0], st2 = pathPoints[1];
            const stAng = Math.atan2(st2.y - st.y, st2.x - st.x);
            const spawnPulse = 0.5 + 0.5 * Math.sin(now * 0.005);
            ctx.save();
            ctx.translate(st.x, st.y); ctx.rotate(stAng);
            ctx.fillStyle=TH.spawnStone0;
            ctx.fillRect(-10, -26, 12, 52);
            ctx.fillStyle=TH.spawnStone1;
            ctx.fillRect(-12, -30, 16, 8); ctx.fillRect(-12, 22, 16, 8);
            const gradS = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
            gradS.addColorStop(0, `rgba(${TH.spawnPortal},${0.75 + spawnPulse*0.25})`);
            gradS.addColorStop(0.6, `rgba(${TH.spawnPortal2},${0.5 + spawnPulse*0.2})`);
            gradS.addColorStop(1, TH.spawnPortalEdge);
            ctx.fillStyle = gradS;
            ctx.beginPath(); ctx.arc(0, 0, 22, 0, 2*Math.PI); ctx.fill();
            ctx.strokeStyle = `rgba(255,140,80,${0.4 + spawnPulse*0.4})`;
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(0, 0, 14 + spawnPulse*3, 0, 2*Math.PI); ctx.stroke();
            ctx.restore();
            // --- Шевроны по пути: куда идут враги ---
            const chevShift = (now * 0.0012) % 1;
            for (let i = 0; i < pathPoints.length - 1; i++) {
                const a = pathPoints[i], b = pathPoints[i+1];
                const segLen = Math.hypot(b.x - a.x, b.y - a.y);
                const steps = Math.max(1, Math.round(segLen / CELL));
                const ang = Math.atan2(b.y - a.y, b.x - a.x);
                for (let k = 0; k < steps; k++) {
                    const t = (k + chevShift) / steps;
                    if (t > 1) continue;
                    const cx = a.x + (b.x - a.x) * t, cy = a.y + (b.y - a.y) * t;
                    ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
                    ctx.strokeStyle = `rgba(255,120,60,${0.28 + 0.18 * Math.sin(now * 0.004 + i * 1.3)})`;
                    ctx.lineWidth = 2; ctx.beginPath();
                    ctx.moveTo(-5, -6); ctx.lineTo(2, 0); ctx.lineTo(-5, 6);
                    ctx.stroke(); ctx.restore();
                }
            }
            // --- Подписи целей (с удержанием в границах канвы) ---
            ctx.font = 'bold 15px Cormorant, serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = 'rgba(255,170,110,0.95)';
            ctx.fillText('ВХОД ОРДЫ', Math.max(80, Math.min(VW - 80, st.x)), Math.max(24, st.y - 44));
            ctx.fillStyle = 'rgba(210,140,255,0.95)';
            ctx.fillText('ЦИТАДЕЛЬ — ОХРАНЯТЬ', Math.max(100, Math.min(VW - 100, end.x)), Math.max(24, end.y - 44));
            // --- Винъетка: поле тонет во мраке по краям ---
            const vg = ctx.createRadialGradient(VW/2, VH/2, Math.min(VW,VH)*0.36, VW/2, VH/2, Math.max(VW,VH)*0.62);
            vg.addColorStop(0, 'rgba(0,0,0,0)');
            vg.addColorStop(1, 'rgba(0,0,0,0.42)');
            ctx.fillStyle = vg; ctx.fillRect(0, 0, VW, VH);
            towers.forEach(t => {
                const x = t.col*CELL+CELL/2, y = t.row*CELL+CELL/2;
                if (t.type === 'buffer') {
                    const pulse = 0.5 + 0.5 * Math.sin(now * 0.003);
                    ctx.beginPath(); ctx.arc(x, y, t.cfg.auraRadius, 0, 2*Math.PI);
                    ctx.fillStyle = `rgba(255,200,100,${0.03 + pulse*0.02})`; ctx.fill();
                    ctx.strokeStyle = `rgba(255,200,100,${0.15 + pulse*0.1})`; ctx.lineWidth=1; ctx.stroke();
                }
                // Отдача на выстреле по породам: пороховые откатываются по стволу,
                // лучник приседает от спуска, чародеи — микро-пульс размера (вспышка уже есть)
                const kick = t.kickT > 0 ? t.kickT * t.kickT : 0; // квадрат: резкий пинок, мягкое возвращение
                const powder = (t.type === 'cannon' || t.type === 'siege');
                const isArcher = (t.type === 'archer');
                const kdx = powder ? Math.cos(t.kickAng) * kick * 4 : 0;
                const kdy = powder ? Math.sin(t.kickAng) * kick * 4 : (isArcher ? kick * 2.5 : 0);
                const pulse = (powder || isArcher) ? 1 : 1 + kick * 0.035;
                const pngT = pngTowers[t.type];
                if (pngOk(pngT)) {
                    ctx.fillStyle = 'rgba(0,0,0,0.4)';
                    ctx.beginPath(); ctx.ellipse(x, y + CELL*0.32, CELL*0.44, CELL*0.13, 0, 0, 2*Math.PI); ctx.fill();
                    const w = CELL * 1.6 * pulse;
                    // верхний ряд карты: спрайт со шпилями уходит за верх канвы и
                    // срезается краем — прижимаем к границе вместо обрезки
                    let sy = y - w*0.66 + kdy;
                    if (sy < 0) sy = 0;
                    ctx.drawImage(pngT, x - w/2 + kdx, sy, w, w);
                } else {
                    const spr = towerSprites[t.type];
                    if (spr) {
                        // тот же прижим верха: процедурный спрайт тоже срезался краем
                        let sy = y - spr.height*0.72/SPRITE_Q + kdy;
                        if (sy < 0) sy = 0;
                        ctx.drawImage(spr, x - spr.width*0.65/SPRITE_Q + kdx, sy, spr.width*1.3/SPRITE_Q * pulse, spr.height*1.3/SPRITE_Q * pulse);
                    }
                }
                ctx.fillStyle='#ffaa00'; ctx.font='bold 12px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='alphabetic';
                for (let i=0;i<t.level;i++) ctx.fillText('★', x-16 + i*11, y-24);
                if (selectedTower===t) {
                    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.005);
                    ctx.beginPath(); ctx.arc(x, y, t.cfg.range, 0, 2*Math.PI);
                    ctx.strokeStyle=`rgba(255,100,100,${0.3 + pulse * 0.3})`;
                    ctx.lineWidth=3; ctx.stroke();
                    ctx.beginPath(); ctx.arc(x, y, 18, 0, 2*Math.PI);
                    ctx.strokeStyle=`rgba(255,200,100,${0.5 + pulse * 0.5})`;
                    ctx.lineWidth=2; ctx.stroke();
                }
            });
            if (selectedBuildType && hoverCol >= 0 && hoverCol < COLS && hoverRow >= 0 && hoverRow < ROWS) {
                const hx = (hoverCol+0.5)*CELL, hy = (hoverRow+0.5)*CELL;
                const range = towerDefs[selectedBuildType].range[0];
                const canBuild = !pathSet.has(`${hoverCol},${hoverRow}`) && !towers.some(t=>t.col===hoverCol && t.row===hoverRow) && gold >= towerDefs[selectedBuildType].cost;
                ctx.beginPath(); ctx.arc(hx, hy, range, 0, 2*Math.PI);
                ctx.fillStyle = canBuild ? 'rgba(100,255,100,0.1)' : 'rgba(255,50,50,0.15)';
                ctx.fill();
                ctx.strokeStyle = canBuild ? 'rgba(100,255,100,0.5)' : 'rgba(255,50,50,0.5)';
                ctx.lineWidth = 2; ctx.stroke();
                ctx.strokeStyle = canBuild ? '#44ff44' : '#ff4444';
                ctx.lineWidth = 2;
                ctx.strokeRect(hoverCol*CELL+2, hoverRow*CELL+2, CELL-4, CELL-4);
            }
            const hpLabels = []; // цифры HP рисуем после всех врагов — со сдвигом скученных меток вверх
            // Глубина: нижние по дорожке рисуются поверх верхних, летуны — поверх всех.
            // Копия, НЕ in-place: порядок enemies определяет приоритет прицеливания башен.
            enemies.slice().sort((a,b) => (a.y + (a.flying ? 10000 : 0)) - (b.y + (b.flying ? 10000 : 0))).forEach(e => {
                ctx.save();
                if (e.invisible) ctx.globalAlpha = 0.25;
                const ex = e.x, ey = e.flying ? e.y - 16 : e.y;
                if (e.flying) {
                    // тень на земле
                    ctx.fillStyle = 'rgba(0,0,0,0.3)';
                    ctx.beginPath(); ctx.ellipse(e.x, e.y + e.size*8, e.size*8, e.size*3.5, 0, 0, 2*Math.PI); ctx.fill();
                }
                const png = e.isBoss ? pngBosses[e.typeIndex] : pngEnemies[e.typeIndex];
                if (pngOk(png)) {
                    if (!e.flying) {
                        ctx.fillStyle = 'rgba(0,0,0,0.35)';
                        ctx.beginPath(); ctx.ellipse(ex, e.y + e.size*14, e.size*13, e.size*4, 0, 0, 2*Math.PI); ctx.fill();
                    }
                    // «дыхание»: лёгкое покачивание по фазе пути (как было с кадрами)
                    const bob = Math.sin((e.animT || 0) * 6) * (e.flying ? 2.5 : 1.2) * Math.min(1.4, e.size);
                    const w = e.size * 50;
                    ctx.drawImage(png, ex - w/2, ey - w/2 + bob, w, w);
                    if (e.isBoss && e.hitFlash > 0) {
                        const fsp = flashSprite(png);
                        if (fsp) {
                            const ga = ctx.globalAlpha;
                            ctx.globalAlpha = ga * Math.min(1, e.hitFlash / 0.12) * 0.4;
                            ctx.drawImage(fsp, ex - w/2, ey - w/2 + bob, w, w);
                            ctx.globalAlpha = ga;
                        }
                    }
                } else {
                    const frames = e.isBoss ? bossSprites[e.typeIndex] : enemySprites[e.typeIndex];
                    const spr = frames[Math.floor((e.animT || 0) * 6) % frames.length];
                    if (spr) {
                        const w = e.size * 50;
                        ctx.drawImage(spr, ex - w/2, ey - w/2, w, w);
                        if (e.isBoss && e.hitFlash > 0) {
                            const fsp = flashSprite(spr);
                            if (fsp) {
                                const ga = ctx.globalAlpha;
                                ctx.globalAlpha = ga * Math.min(1, e.hitFlash / 0.12) * 0.4;
                                ctx.drawImage(fsp, ex - w/2, ey - w/2, w, w);
                                ctx.globalAlpha = ga;
                            }
                        }
                        // заморозка: ледяная корка поверх спрайта + тающий подтёк
                        // в последние 0.6с (корка «плывёт» вниз перед освобождением)
                        if (e.frozen) {
                            const icp = iceSprite(spr);
                            if (icp) {
                                const ga = ctx.globalAlpha;
                                const melt = e.frozenTimer < 0.6 ? Math.max(0.25, 1 - e.frozenTimer*1.25) : 1;
                                ctx.globalAlpha = ga * 0.9 * melt;
                                const meltOff = e.frozenTimer < 0.6 ? (0.6 - e.frozenTimer) * 10 : 0;
                                ctx.drawImage(icp, ex - w/2, ey - w/2 + meltOff, w, w);
                                ctx.globalAlpha = ga;
                                // хрустальные искорки на корке
                                ctx.fillStyle = `rgba(240,252,255,0.9)`;
                                [[0.34, 0.3], [0.68, 0.5], [0.5, 0.72]].forEach(([fx, fy], i) => {
                                    const tw = 0.5 + 0.5*Math.sin((e.frozenTimer||0)*9 + i*2.1);
                                    ctx.globalAlpha = ga * 0.85 * tw * melt;
                                    ctx.fillRect(ex - w/2 + w*fx - 1, ey - w/2 + w*fy + meltOff, 2.4, 2.4);
                                });
                                ctx.globalAlpha = ga;
                            }
                        }
                    }
                }
                if (e.hp < e.maxHp) {
                    const w = e.size*22;
                    ctx.fillStyle='#1a1a1a';
                    ctx.fillRect(ex-w/2-1, ey-e.size*14-5, w+2, 6);
                    const hpGrad = ctx.createLinearGradient(ex-w/2, 0, ex-w/2+w*(e.hp/e.maxHp), 0);
                    hpGrad.addColorStop(0, '#ff3333');
                    hpGrad.addColorStop(1, '#ff6666');
                    ctx.fillStyle = hpGrad;
                    ctx.fillRect(ex-w/2, ey-e.size*14-4, w*(e.hp/e.maxHp), 4);
                    if (showHpNumbers) {
                        // цифры HP — по тумблеру «Цифры», полоска видна всегда;
                        // рисуем отложенно: скученные враги сдвигают метки вверх, без наложения
                        hpLabels.push({ x: ex, y: ey - e.size*14 - 8, txt: `${Math.ceil(e.hp)}/${e.maxHp}` });
                    }
                }
                // Кольца статусов (щит/неуязвимость/ярость) — полупрозрачные: в плотной колонне
                // не должны закрывать соседних мобов (жалоба автора на «шарики и круги»)
                ctx.globalAlpha *= 0.72;
                if (e.shieldActive) { ctx.strokeStyle='#ffaa00'; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(ex, ey, e.size*13, 0, 2*Math.PI); ctx.stroke(); }
                if (e.dmgShieldActive) { ctx.strokeStyle='#4488ff'; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(ex, ey, e.size*13, 0, 2*Math.PI); ctx.stroke(); }
                if (e.invuln) { ctx.strokeStyle='#ffdd00'; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(ex, ey, e.size*14, 0, 2*Math.PI); ctx.stroke(); }
                if (e.curseTimer > 0) { // проклятие Чернокнижника — пурпурный пунктир (читается как «сглаз»)
                    ctx.strokeStyle='#b04dff'; ctx.lineWidth=2; ctx.setLineDash([4,3]);
                    ctx.beginPath(); ctx.arc(ex, ey, e.size*13, 0, 2*Math.PI); ctx.stroke(); ctx.setLineDash([]);
                }
                if (e.dotTimer > 0 && (e.dotCorr||0) > 0) { // яд Алхимика плавит броню — зелёное кольцо
                    ctx.strokeStyle='rgba(136,204,68,0.9)'; ctx.lineWidth=2;
                    ctx.beginPath(); ctx.arc(ex, ey, e.size*12, 0, 2*Math.PI); ctx.stroke();
                }
                if (e.berserk && e.hp < e.maxHp*AB.berserk.hpThreshold) { ctx.strokeStyle='red'; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(ex, ey, e.size*15, 0, 2*Math.PI); ctx.stroke(); }
                ctx.globalAlpha = e.invisible ? 0.25 : 1;
                ctx.restore();
            });
            if (showHpNumbers && hpLabels.length) {
                // раскладка меток: одна полоса y — без пересечений, конфликтные уезжают на строку выше
                ctx.font = 'bold 10px sans-serif';
                ctx.textAlign = 'center';
                const bands = [];
                hpLabels.forEach(l => {
                    const w = ctx.measureText(l.txt).width;
                    let y = l.y, placed = false;
                    while (!placed) {
                        let band = bands.find(b => Math.abs(b.y - y) < 2);
                        if (!band) { band = { y, items: [] }; bands.push(band); }
                        if (band.items.every(it => l.x + w/2 < it.x0 - 2 || l.x - w/2 > it.x1 + 2)) {
                            band.items.push({ x0: l.x - w/2, x1: l.x + w/2 });
                            l.dy = y - l.y;
                            placed = true;
                        } else y -= 11;
                    }
                });
                hpLabels.forEach(l => {
                    const yy = l.y + (l.dy || 0);
                    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
                    ctx.lineWidth = 3;
                    ctx.strokeText(l.txt, l.x, yy);
                    ctx.fillStyle = '#ffe9d2';
                    ctx.fillText(l.txt, l.x, yy);
                });
            }
            projectiles.forEach(p => {
                ctx.save();
                // шлейф снаряда
                if (p.trail && p.trail.length > 1) {
                    for (let i = 1; i < p.trail.length; i++) {
                        const a = (i / p.trail.length) * 0.28;
                        ctx.globalAlpha = a;
                        ctx.strokeStyle = p.color;
                        ctx.lineWidth = 1.5 + i * 0.6;
                        ctx.beginPath();
                        ctx.moveTo(p.trail[i-1].x, p.trail[i-1].y);
                        ctx.lineTo(p.trail[i].x, p.trail[i].y);
                        ctx.stroke();
                    }
                    ctx.globalAlpha = 1;
                }
                const ang = p.dir || 0, t = p.animT || 0;
                if (p.type === 'archer') {
                    // стрела: тёмное древко, стальной наконечник, оперение
                    ctx.translate(p.x, p.y); ctx.rotate(ang);
                    ctx.strokeStyle = '#3b2a1c'; ctx.lineWidth = 2.4;
                    ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(6, 0); ctx.stroke();
                    ctx.fillStyle = '#cfd2d6';
                    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(5.5, -2.6); ctx.lineTo(5.5, 2.6); ctx.closePath(); ctx.fill();
                    ctx.strokeStyle = '#8a5a33'; ctx.lineWidth = 1.6;
                    ctx.beginPath(); ctx.moveTo(-9, -2.6); ctx.lineTo(-5, 0); ctx.lineTo(-9, 2.6); ctx.stroke();
                } else if (p.type === 'cannon') {
                    // чугунное ядро: дымный след, отсвет углей позади
                    for (let i = 0; i < p.trail.length; i++) {
                        const tp = p.trail[i], k = i / p.trail.length;
                        ctx.globalAlpha = 0.10 + k * 0.12;
                        ctx.fillStyle = '#55504a';
                        ctx.beginPath(); ctx.arc(tp.x, tp.y, 2 + (1-k) * 4, 0, 2*Math.PI); ctx.fill();
                    }
                    ctx.globalAlpha = 1;
                    const cg = ctx.createRadialGradient(p.x - 2, p.y - 2, 1, p.x, p.y, 6);
                    cg.addColorStop(0, '#4a4a52'); cg.addColorStop(1, '#15151a');
                    ctx.fillStyle = cg;
                    ctx.beginPath(); ctx.arc(p.x, p.y, 5.5, 0, 2*Math.PI); ctx.fill();
                    ctx.globalAlpha = 0.5 + 0.3 * Math.sin(t * 20);
                    ctx.fillStyle = '#ff7a20';
                    ctx.beginPath(); ctx.arc(p.x - Math.cos(ang) * 6, p.y - Math.sin(ang) * 6, 2.2, 0, 2*Math.PI); ctx.fill();
                    ctx.globalAlpha = 1;
                } else if (p.type === 'ice') {
                    // ледяной осколок вдоль полёта
                    ctx.translate(p.x, p.y); ctx.rotate(ang);
                    ctx.shadowColor = '#88ccff'; ctx.shadowBlur = 8;
                    const ig = ctx.createLinearGradient(-8, 0, 9, 0);
                    ig.addColorStop(0, '#d8f2ff'); ig.addColorStop(1, '#7ec3ef');
                    ctx.fillStyle = ig;
                    ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(0, 3.2); ctx.lineTo(-8, 0); ctx.lineTo(0, -3.2); ctx.closePath(); ctx.fill();
                    ctx.strokeStyle = 'rgba(240,252,255,0.9)'; ctx.lineWidth = 1;
                    ctx.stroke();
                } else if (p.type === 'magic') {
                    // сфера Чернокнижника: тёмное ядро, сиреневое сияние, два спутника
                    ctx.shadowColor = '#cc66ff'; ctx.shadowBlur = 10;
                    const mg = ctx.createRadialGradient(p.x - 1.5, p.y - 1.5, 0.5, p.x, p.y, 5);
                    mg.addColorStop(0, '#e9b8ff'); mg.addColorStop(0.55, '#b04dff'); mg.addColorStop(1, '#3a1058');
                    ctx.fillStyle = mg;
                    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 2*Math.PI); ctx.fill();
                    ctx.shadowBlur = 0;
                    for (let i = 0; i < 2; i++) {
                        const a2 = t * 7 + i * Math.PI;
                        ctx.fillStyle = 'rgba(233,184,255,0.85)';
                        ctx.beginPath(); ctx.arc(p.x + Math.cos(a2) * 7.5, p.y + Math.sin(a2) * 7.5, 1.5, 0, 2*Math.PI); ctx.fill();
                    }
                } else if (p.type === 'poison') {
                    // сгусток яда: тёмная жижа, пузырьки, блик
                    ctx.fillStyle = '#4f7a1e';
                    ctx.beginPath(); ctx.arc(p.x, p.y, 5.5, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle = '#88cc44';
                    ctx.beginPath(); ctx.arc(p.x - 1.2, p.y - 1.2, 3.4, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle = '#c8e890';
                    ctx.beginPath(); ctx.arc(p.x - 2, p.y - 2, 1.2, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle = '#2f4d12';
                    const bub = Math.sin(t * 9) * 1.2;
                    ctx.beginPath(); ctx.arc(p.x + 2, p.y - 3 - bub, 0.9, 0, 2*Math.PI); ctx.fill();
                    ctx.beginPath(); ctx.arc(p.x + 3, p.y + 2 + bub * 0.6, 0.7, 0, 2*Math.PI); ctx.fill();
                } else if (p.type === 'siege') {
                    // осадный болт: тяжёлое древко, гранёный наконечник, обмотка
                    ctx.translate(p.x, p.y); ctx.rotate(ang);
                    ctx.strokeStyle = '#241a12'; ctx.lineWidth = 4;
                    ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(6, 0); ctx.stroke();
                    ctx.strokeStyle = '#4a3a28'; ctx.lineWidth = 4.6;
                    ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(-3, 0); ctx.stroke();
                    ctx.fillStyle = '#9aa0a8';
                    ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(5, -3); ctx.lineTo(5, 3); ctx.closePath(); ctx.fill();
                    ctx.fillStyle = '#c9c2b4';
                    ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(7.5, -1.4); ctx.lineTo(7.5, 1.4); ctx.closePath(); ctx.fill();
                } else {
                    // запасной вариант — тлеющее ядро
                    ctx.shadowColor = p.color; ctx.shadowBlur = 10;
                    ctx.fillStyle = p.color;
                    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 2*Math.PI); ctx.fill();
                }
                ctx.restore();
            });
            effects.forEach(ef => {
                if (ef.type==='muzzle') {
                    // Вспышка выстрела — три породы вместо старой звезды:
                    // порох (Пушка/Осадная) — сноп пламени из ствола + дуга дыма;
                    // лучник — спуск тетивы со штрихами к цели; чародеи — мягкий ореол в цвет снаряда
                    const a = ef.timer/0.15;
                    ctx.save(); ctx.translate(ef.x, ef.y); ctx.rotate(ef.ang || 0);
                    if (ef.kind === 'powder') {
                        const L = (ef.big ? 24 : 17) * (0.6 + 0.4*a);
                        ctx.globalAlpha = a * 0.95;
                        const fg = ctx.createLinearGradient(6, 0, L + 4, 0);
                        fg.addColorStop(0, 'rgba(255,224,130,0.95)');
                        fg.addColorStop(0.5, ef.color);
                        fg.addColorStop(1, 'rgba(120,40,10,0)');
                        ctx.fillStyle = fg;
                        ctx.beginPath();
                        ctx.moveTo(6, -2.5); ctx.lineTo(L, -5.5); ctx.lineTo(L + 4, 0);
                        ctx.lineTo(L, 5.5); ctx.lineTo(6, 2.5); ctx.closePath(); ctx.fill();
                        ctx.globalAlpha = a * 0.45;
                        ctx.strokeStyle = 'rgba(122,108,92,0.9)'; ctx.lineWidth = 1.6;
                        ctx.beginPath(); ctx.arc(1, 0, 9 + (1-a)*6, -1.15, 1.15); ctx.stroke();
                    } else if (ef.kind === 'bow') {
                        ctx.globalAlpha = a * 0.85;
                        ctx.strokeStyle = '#e8d9a0'; ctx.lineWidth = 1.4;
                        ctx.beginPath(); ctx.arc(-3, 0, 8, -1.2, 1.2); ctx.stroke();
                        ctx.globalAlpha = a * 0.6;
                        ctx.strokeStyle = ef.color; ctx.lineWidth = 1.2;
                        for (let i = -1; i <= 1; i++) {
                            ctx.beginPath(); ctx.moveTo(7, i*2.4); ctx.lineTo(15 + (i===0?4:0), i*2.7); ctx.stroke();
                        }
                    } else {
                        ctx.globalAlpha = a * 0.75;
                        const gg = ctx.createRadialGradient(0, 0, 1, 0, 0, 12);
                        gg.addColorStop(0, ef.color); gg.addColorStop(1, 'rgba(0,0,0,0)');
                        ctx.fillStyle = gg;
                        ctx.beginPath(); ctx.arc(0, 0, 12, 0, 2*Math.PI); ctx.fill();
                    }
                    ctx.restore();
                }
                else if (ef.type==='explosion') {
                    // взрыв Пушки: ядро дыма, огненный шар, ударная волна
                    const a = ef.timer/0.5, k = 1-a;
                    ctx.fillStyle = `rgba(26,18,12,${a*0.55})`;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, ef.radius*0.5, 0, 2*Math.PI); ctx.fill();
                    const eg = ctx.createRadialGradient(ef.x, ef.y, 2, ef.x, ef.y, ef.radius*(0.45+k*0.35));
                    eg.addColorStop(0, `rgba(255,210,90,${a*0.9})`);
                    eg.addColorStop(0.6, `rgba(255,110,20,${a*0.55})`);
                    eg.addColorStop(1, 'rgba(120,30,0,0)');
                    ctx.fillStyle = eg;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, ef.radius*(0.45+k*0.35), 0, 2*Math.PI); ctx.fill();
                    ctx.strokeStyle = `rgba(255,170,70,${a*0.7})`; ctx.lineWidth = 2.5;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, ef.radius*k, 0, 2*Math.PI); ctx.stroke();
                }
                else if (ef.type==='spark') {
                    // попадание: расходящиеся лучи + угасающее пятно
                    const a = ef.timer/0.3;
                    ctx.save(); ctx.translate(ef.x, ef.y);
                    ctx.globalAlpha = a;
                    ctx.strokeStyle = ef.color; ctx.lineWidth = 1.6;
                    for (let i = 0; i < 6; i++) {
                        const an = i * 1.047 + 0.4, r1 = 4 + (1-a) * 9;
                        ctx.beginPath(); ctx.moveTo(Math.cos(an)*3, Math.sin(an)*3); ctx.lineTo(Math.cos(an)*r1, Math.sin(an)*r1); ctx.stroke();
                    }
                    ctx.globalAlpha = a * 0.3;
                    ctx.fillStyle = ef.color;
                    ctx.beginPath(); ctx.arc(0, 0, 5 + (1-a) * 3, 0, 2*Math.PI); ctx.fill();
                    ctx.restore();
                }
                else if (ef.type==='freeze') { ctx.strokeStyle='#88ccff'; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(ef.x, ef.y, 22, 0, 2*Math.PI); ctx.stroke(); }
                else if (ef.type==='multishot') {
                    // Мультишот лучника (4 ур.): три стрелы-росчерка веером по реальным направлениям выстрела
                    const a = ef.timer/ef.maxTimer;
                    const angs = ef.angs || [0, -0.35, 0.35];
                    for (let i = 0; i < angs.length; i++) {
                        ctx.save(); ctx.translate(ef.x, ef.y); ctx.rotate(angs[i]);
                        const off = 12 + (1-a) * 16; // росчерк уносится вперёд, за снарядом
                        ctx.globalAlpha = a * 0.9;
                        ctx.strokeStyle = '#caa64c'; ctx.lineWidth = 2;
                        ctx.beginPath(); ctx.moveTo(off, 0); ctx.lineTo(off + 15, 0); ctx.stroke();
                        ctx.fillStyle = '#e8d9a0';
                        ctx.beginPath(); ctx.moveTo(off + 20, 0); ctx.lineTo(off + 14, -2.4); ctx.lineTo(off + 14, 2.4); ctx.closePath(); ctx.fill();
                        ctx.globalAlpha = a * 0.5;
                        ctx.strokeStyle = 'rgba(255,220,140,0.8)'; ctx.lineWidth = 1;
                        ctx.beginPath(); ctx.moveTo(off - 10, 0); ctx.lineTo(off - 1, 0); ctx.stroke();
                        ctx.restore();
                    }
                }
                else if (ef.type==='pierceLine') {
                    // Осадная: след пробития — светящаяся риска вдоль коридора, быстро гаснет
                    const a = ef.timer/ef.maxTimer;
                    ctx.save(); ctx.translate(ef.x, ef.y); ctx.rotate(ef.ang || 0);
                    ctx.globalAlpha = a * 0.75;
                    ctx.strokeStyle = ef.color; ctx.lineWidth = 3; ctx.shadowColor = ef.color; ctx.shadowBlur = 8;
                    ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(ef.len, 0); ctx.stroke();
                    ctx.shadowBlur = 0;
                    ctx.globalAlpha = a;
                    ctx.strokeStyle = 'rgba(242,238,226,0.9)'; ctx.lineWidth = 1.2;
                    ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(ef.len, 0); ctx.stroke();
                    ctx.restore();
                }
                else if (ef.type==='chainArc') {
                    // Цепная молния шамана: зигзаг-арки по фактическим прыжкам разряда;
                    // точки дрожи предвычислены при выстреле — линия стабильна между кадрами
                    const a = ef.timer/ef.maxTimer;
                    ctx.save();
                    ctx.shadowColor = ef.color; ctx.shadowBlur = 12;
                    ctx.globalAlpha = a * 0.9;
                    ctx.strokeStyle = 'rgba(255,214,74,0.95)'; ctx.lineWidth = 2.4;
                    for (const s of ef.segs) {
                        ctx.beginPath(); ctx.moveTo(s.x1, s.y1);
                        for (const pt of s.pts) ctx.lineTo(pt[0], pt[1]);
                        ctx.lineTo(s.x2, s.y2); ctx.stroke();
                    }
                    ctx.shadowBlur = 0;
                    ctx.globalAlpha = a;
                    ctx.strokeStyle = 'rgba(255,252,214,0.95)'; ctx.lineWidth = 1;
                    for (const s of ef.segs) {
                        ctx.beginPath(); ctx.moveTo(s.x1, s.y1);
                        for (const pt of s.pts) ctx.lineTo(pt[0], pt[1]);
                        ctx.lineTo(s.x2, s.y2); ctx.stroke();
                    }
                    ctx.restore();
                }
                else if (ef.type==='lightningBolt') {
                    // разряд в врага: предвычисленное русло + ветви, двойной stroke
                    // (широкий ореол + белое ядро), мерцает только альфа
                    const a = ef.timer/ef.maxTimer;
                    const drawPts = (pts, brs, lw, col, blur) => {
                        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.shadowColor = blur; ctx.shadowBlur = blur ? 12 : 0;
                        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
                        for (const p of pts) ctx.lineTo(p[0], p[1]);
                        ctx.stroke();
                        for (const b of (brs||[])) { ctx.beginPath(); ctx.moveTo(b[0][0], b[0][1]); for (const p of b) ctx.lineTo(p[0], p[1]); ctx.stroke(); }
                        ctx.shadowBlur = 0;
                    };
                    drawPts(ef.pts, ef.brs, 5, `rgba(255,170,20,${a*0.45})`, '#ffaa00');
                    drawPts(ef.pts, ef.brs, 1.6, `rgba(255,255,210,${a})`, null);
                }
                else if (ef.type==='frostRing') { const a = ef.timer/ef.maxTimer; const r = ef.maxRadius*(1-a); ctx.strokeStyle=`rgba(150,200,255,${a*0.7})`; ctx.lineWidth=4; ctx.beginPath(); ctx.arc(ef.x, ef.y, r, 0, 2*Math.PI); ctx.stroke(); ctx.strokeStyle=`rgba(200,230,255,${a*0.3})`; ctx.lineWidth=8; ctx.beginPath(); ctx.arc(ef.x, ef.y, r, 0, 2*Math.PI); ctx.stroke(); }
                else if (ef.type==='fireExplosion') { const a = ef.timer/ef.maxTimer; const r = 30*(1-a+0.3); ctx.fillStyle=`rgba(255,${100+Math.random()*100},0,${a*0.6})`; ctx.beginPath(); ctx.arc(ef.x, ef.y, r, 0, 2*Math.PI); ctx.fill(); ctx.strokeStyle=`rgba(255,200,0,${a})`; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(ef.x, ef.y, r, 0, 2*Math.PI); ctx.stroke(); }
                else if (ef.type==='lightningStrike') {
                    // столб молнии при ударе по земле: предвычисленное русло, ядро
                    // светлое и узкое, ореол широкий; на поздней фазе гаснет рывками
                    const a = ef.timer/ef.maxTimer;
                    const flick = a > 0.4 ? 1 : (0.5 + 0.5*Math.abs(Math.sin((ef.maxTimer-ef.timer)*38 + ef.x)));
                    const drawPts = (pts, brs, lw, col, blur) => {
                        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.shadowColor = blur; ctx.shadowBlur = blur ? 14 : 0;
                        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
                        for (const p of pts) ctx.lineTo(p[0], p[1]);
                        ctx.stroke();
                        for (const b of (brs||[])) { ctx.beginPath(); ctx.moveTo(b[0][0], b[0][1]); for (const p of b) ctx.lineTo(p[0], p[1]); ctx.stroke(); }
                        ctx.shadowBlur = 0;
                    };
                    drawPts(ef.pts, ef.brs, 6, `rgba(255,200,60,${a*0.5*flick})`, '#ffaa00');
                    drawPts(ef.pts, ef.brs, 2, `rgba(255,255,190,${a*flick})`, null);
                }
                else if (ef.type==='boltImpact') {
                    // точка попадания разряда: вспышка + 5 резких лучей в стороны
                    const a = ef.timer/ef.maxTimer;
                    ctx.save(); ctx.translate(ef.x, ef.y);
                    const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 26*(1.4-a));
                    g.addColorStop(0, `rgba(255,255,220,${a*0.9})`);
                    g.addColorStop(1, 'rgba(255,170,30,0)');
                    ctx.fillStyle = g;
                    ctx.beginPath(); ctx.arc(0, 0, 26*(1.4-a), 0, 2*Math.PI); ctx.fill();
                    ctx.strokeStyle = `rgba(255,225,120,${a})`; ctx.lineWidth = 1.4;
                    for (let i = 0; i < 5; i++) {
                        const an = i*1.256 + 0.35, r1 = 8 + (1-a)*16;
                        ctx.beginPath(); ctx.moveTo(Math.cos(an)*4, Math.sin(an)*4); ctx.lineTo(Math.cos(an)*r1, Math.sin(an)*r1); ctx.stroke();
                    }
                    ctx.restore();
                }
                else if (ef.type==='frostSpread') {
                    // фронт волны стужи: два кольца + лучи-кристаллы, растущие
                    // с фронтом (углы детерминированы seed — не дрожат между кадрами)
                    const a = ef.timer/ef.maxTimer; const r = ef.maxRadius*(1-a);
                    ctx.strokeStyle=`rgba(150,200,255,${a*0.4})`; ctx.lineWidth=6;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, r, 0, 2*Math.PI); ctx.stroke();
                    ctx.strokeStyle=`rgba(200,230,255,${a*0.2})`; ctx.lineWidth=14;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, r, 0, 2*Math.PI); ctx.stroke();
                    const rays = ef.rays || 14;
                    for (let i = 0; i < rays; i++) {
                        const an = (i/rays)*Math.PI*2 + ef.seed*0.4;
                        const rl = r * (0.35 + 0.3*Math.abs(Math.sin(i*2.7 + ef.seed)));
                        ctx.strokeStyle = `rgba(210,240,255,${a*0.45})`; ctx.lineWidth = 1.6;
                        ctx.beginPath();
                        ctx.moveTo(ef.x + Math.cos(an)*r*0.55, ef.y + Math.sin(an)*r*0.55);
                        ctx.lineTo(ef.x + Math.cos(an)*rl, ef.y + Math.sin(an)*rl);
                        ctx.stroke();
                        // кристалл на конце луча
                        const sx = ef.x + Math.cos(an)*rl, sy = ef.y + Math.sin(an)*rl;
                        ctx.save(); ctx.translate(sx, sy); ctx.rotate(an);
                        ctx.fillStyle = `rgba(225,245,255,${a*0.55})`;
                        ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(0, -2.4); ctx.lineTo(-3, 0); ctx.lineTo(0, 2.4); ctx.closePath(); ctx.fill();
                        ctx.restore();
                    }
                }
                else if (ef.type==='fireballFall') {
                    const a = ef.timer/ef.maxTimer; const cy = ef.y + (ef.targetY - ef.y) * (1-a);
                    const wob = Math.sin((ef.maxTimer-ef.timer)*9 + ef.w*2.2) * 3 * (ef.wob||0);
                    const mx = ef.x + wob;
                    // дымный шлейф: расширяющиеся клубы позади метеора
                    for (let s = 1; s <= 3; s++) {
                        ctx.fillStyle = `rgba(110,58,42,${a*0.3/s})`;
                        ctx.beginPath(); ctx.arc(mx - wob*s*0.6, cy - (14 + 13*s)*(1-a) - 10, (5 + 3*s)*(1-a)*a + 3, 0, 2*Math.PI); ctx.fill();
                    }
                    // огненный хвост — капля-градиент к земле
                    const tail = ctx.createLinearGradient(mx, cy - 34*(1-a) - 12, mx, cy);
                    tail.addColorStop(0, 'rgba(255,60,20,0)');
                    tail.addColorStop(1, `rgba(255,${120+Math.random()*80},20,${a*0.6})`);
                    ctx.fillStyle = tail;
                    ctx.beginPath(); ctx.ellipse(mx, cy - 17*(1-a) - 8, 4.5, 17*(1-a) + 6, 0, 0, 2*Math.PI); ctx.fill();
                    // голова метеора: ядро + белая точка
                    ctx.fillStyle=`rgba(255,${100+Math.random()*100},0,${a})`; ctx.shadowColor='#ff4400'; ctx.shadowBlur=14;
                    ctx.beginPath(); ctx.arc(mx, cy, 6+Math.random()*3, 0, 2*Math.PI); ctx.fill();
                    ctx.fillStyle=`rgba(255,220,0,${a*0.7})`;
                    ctx.beginPath(); ctx.arc(mx, cy, 3.5+Math.random()*2, 0, 2*Math.PI); ctx.fill();
                    // удар о землю — вспышка
                    if (a < 0.18) {
                        const ia = (0.18 - a) / 0.18;
                        ctx.strokeStyle = `rgba(255,180,60,${ia*0.9})`; ctx.lineWidth = 3;
                        ctx.beginPath(); ctx.arc(ef.x, ef.targetY, 10 + ia*34, 0, 2*Math.PI); ctx.stroke();
                        ctx.fillStyle = `rgba(255,140,30,${ia*0.4})`;
                        ctx.beginPath(); ctx.arc(ef.x, ef.targetY, 6 + ia*20, 0, 2*Math.PI); ctx.fill();
                    }
                    ctx.shadowBlur=0;
                }
                else if (ef.type==='meteorImpact') {
                    // ударная волна падения метеора: расширяющееся кольцо,
                    // огненная вспышка, выброс земли по дуге
                    const a = ef.timer/ef.maxTimer, k = 1-a;
                    const g = ctx.createRadialGradient(ef.x, ef.y, 1, ef.x, ef.y, 30*k + 8);
                    g.addColorStop(0, `rgba(255,240,180,${a*0.85})`);
                    g.addColorStop(0.45, `rgba(255,130,30,${a*0.5})`);
                    g.addColorStop(1, 'rgba(120,40,0,0)');
                    ctx.fillStyle = g;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, 30*k + 8, 0, 2*Math.PI); ctx.fill();
                    ctx.strokeStyle = `rgba(255,160,50,${a*0.7})`; ctx.lineWidth = 2.5;
                    ctx.beginPath(); ctx.ellipse(ef.x, ef.y, 34*k + 4, (34*k + 4)*0.45, 0, 0, 2*Math.PI); ctx.stroke();
                    ctx.fillStyle = `rgba(90,50,26,${a*0.6})`;
                    for (let i = 0; i < 5; i++) {
                        const an = -0.4 - i*0.12, rr = (12 + (i%2)*7) * k + 4;
                        ctx.beginPath(); ctx.arc(ef.x + Math.cos(an+Math.PI)*rr*0.5, ef.y + Math.sin(an+Math.PI)*rr*0.35, 2.6*k + 0.8, 0, 2*Math.PI); ctx.fill();
                    }
                }
                else if (ef.type==='iceShard') {
                    // ледяной осколок-кристалл: ромб с гранью и бликом, вращается,
                    // на излёте вспыхивает и тает
                    const a = Math.min(1, ef.timer/ef.maxTimer*1.6);
                    const x = ef.x + ef.vx * (ef.maxTimer - ef.timer), y = ef.y + ef.vy * (ef.maxTimer - ef.timer);
                    ctx.save(); ctx.translate(x, y); ctx.rotate(ef.rot + ef.rotSpd*(ef.maxTimer-ef.timer));
                    ctx.fillStyle = `rgba(150,205,245,${a*0.5})`;
                    ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(5, -3); ctx.lineTo(0, 12); ctx.lineTo(-5, -3); ctx.closePath(); ctx.fill();
                    ctx.strokeStyle = `rgba(205,240,255,${a})`; ctx.lineWidth = 1.6;
                    ctx.shadowColor = '#aaddff'; ctx.shadowBlur = 8;
                    ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(5, -3); ctx.lineTo(0, 12); ctx.lineTo(-5, -3); ctx.closePath(); ctx.stroke();
                    ctx.shadowBlur = 0;
                    ctx.strokeStyle = `rgba(255,255,255,${a*0.8})`; ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(0, 8); ctx.stroke();
                    ctx.restore();
                }
                else if (ef.type==='frostPatch') {
                    // пятно инея: эллипс + веер морозных узоров из центра
                    // (углы детерминированы seed — узор стабилен)
                    const a = ef.timer/ef.maxTimer;
                    ctx.fillStyle = `rgba(160,215,255,${a*0.18})`;
                    ctx.beginPath(); ctx.ellipse(ef.x, ef.y, ef.r, ef.r*0.55, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.strokeStyle = `rgba(220,245,255,${a*0.3})`; ctx.lineWidth = 1.5; ctx.stroke();
                    ctx.strokeStyle = `rgba(235,250,255,${a*0.35})`; ctx.lineWidth = 1;
                    for (let i = 0; i < 7; i++) {
                        const an = i*0.897 + ef.seed;
                        const rl = ef.r * (0.45 + 0.35*Math.abs(Math.sin(i*3.1 + ef.seed)));
                        ctx.beginPath();
                        ctx.moveTo(ef.x, ef.y);
                        ctx.quadraticCurveTo(
                            ef.x + Math.cos(an+0.3)*rl*0.6, ef.y + Math.sin(an)*rl*0.33 - 3,
                            ef.x + Math.cos(an)*rl, ef.y + Math.sin(an)*rl*0.55);
                        ctx.stroke();
                    }
                }
                else if (ef.type==='scorch') {
                    // выжженный кратер: чернота, тлеющая кайма, угли мерцают
                    // (детерминированно по таймеру), тонкий дымок уходит вверх
                    const a = ef.timer/ef.maxTimer;
                    ctx.fillStyle = `rgba(15,8,5,${a*0.55})`;
                    ctx.beginPath(); ctx.ellipse(ef.x, ef.y, ef.r, ef.r*0.5, 0, 0, 2*Math.PI); ctx.fill();
                    ctx.strokeStyle = `rgba(255,90,20,${a*0.35})`; ctx.lineWidth = 2; ctx.stroke();
                    for (let i = 0; i < 4; i++) {
                        const cx = ef.x + Math.sin(i*2.4 + ef.seed)*ef.r*0.55;
                        const cy = ef.y + Math.cos(i*1.9 + ef.seed)*ef.r*0.28;
                        const fl = 0.5 + 0.5*Math.sin((ef.maxTimer-ef.timer)*7 + i*2.1);
                        ctx.fillStyle = `rgba(255,${90+fl*90},20,${a*0.5*fl})`;
                        ctx.beginPath(); ctx.arc(cx, cy, 2 + fl*1.6, 0, 2*Math.PI); ctx.fill();
                    }
                    ctx.fillStyle = `rgba(120,110,100,${a*0.14})`;
                    const dy = (ef.maxTimer-ef.timer)*9;
                    ctx.beginPath(); ctx.arc(ef.x + Math.sin((ef.maxTimer-ef.timer)*1.5 + ef.seed)*5, ef.y - ef.r*0.4 - dy, 5 + dy*0.35, 0, 2*Math.PI); ctx.fill();
                }
                else if (ef.type==='strikeGlow') {
                    const a = ef.timer/ef.maxTimer;
                    const g = ctx.createRadialGradient(ef.x, ef.y, 2, ef.x, ef.y, 60);
                    g.addColorStop(0, `rgba(255,255,200,${a*0.7})`);
                    g.addColorStop(1, 'rgba(255,200,60,0)');
                    ctx.fillStyle = g;
                    ctx.beginPath(); ctx.arc(ef.x, ef.y, 60, 0, 2*Math.PI); ctx.fill();
                }
                else if (ef.type==='frostEdge') {
                    const a = ef.timer/ef.maxTimer;
                    const eg = ctx.createLinearGradient(0, 0, 0, VH);
                    eg.addColorStop(0, `rgba(190,230,255,${a*0.4})`);
                    eg.addColorStop(0.18, 'rgba(190,230,255,0)');
                    eg.addColorStop(0.82, 'rgba(190,230,255,0)');
                    eg.addColorStop(1, `rgba(190,230,255,${a*0.4})`);
                    ctx.fillStyle = eg; ctx.fillRect(0, 0, VW, VH);
                    const eg2 = ctx.createLinearGradient(0, 0, VW, 0);
                    eg2.addColorStop(0, `rgba(190,230,255,${a*0.35})`);
                    eg2.addColorStop(0.14, 'rgba(190,230,255,0)');
                    eg2.addColorStop(0.86, 'rgba(190,230,255,0)');
                    eg2.addColorStop(1, `rgba(190,230,255,${a*0.35})`);
                    ctx.fillStyle = eg2; ctx.fillRect(0, 0, VW, VH);
                }
                else if (ef.type==='spellTint') { const a = ef.timer/ef.maxTimer; ctx.fillStyle=`rgba(${ef.color},${a*0.08})`; ctx.fillRect(0,0,VW,VH); }
            });
            particles.forEach(p => { ctx.fillStyle = p.color; ctx.globalAlpha = p.life*0.9; ctx.fillRect(p.x-2, p.y-2, 4, 4); ctx.globalAlpha=1; });
            // снег поверх поля, под погодными модами
            if (TD_THEME.weather && TD_THEME.weather.snow) { ctx.fillStyle = 'rgba(225,238,252,0.8)'; snowflakes.forEach(f => ctx.fillRect(f.x, f.y, f.s, f.s)); }
            floatingTexts.forEach(t => {
                ctx.font = "bold 16px 'Grenze Gotisch', 'Cormorant', sans-serif"; // локальные шрифты: Cinzel не подключался, канва молча падала в sans-serif
                ctx.textAlign = 'center';
                ctx.fillStyle = '#ffdd00';
                ctx.globalAlpha = Math.min(1, t.life * 2);
                ctx.shadowColor = '#ff8800';
                ctx.shadowBlur = 8;
                ctx.fillText(t.text, t.x, t.y);
                ctx.shadowBlur = 0;
                ctx.globalAlpha = 1;
            });
            // модификаторы-погода: ночь и туман
            const activeMod = getWaveMod(waveNum + (waveActive ? 1 : 0));
            // погода-моды: ночь и туман; TD_MAP.fog.always — постоянный туман темы (necro)
            if ((activeMod && (activeMod.id === 'night' || activeMod.id === 'fog')) || TD_MAP.fog.always) {
                if (activeMod && activeMod.id === 'night') {
                    ctx.fillStyle = 'rgba(8,8,35,0.5)';
                    ctx.fillRect(0, 0, VW, VH);
                    ctx.save();
                    ctx.globalCompositeOperation = 'lighter';
                    torches.forEach(t => {
                        const flicker = 0.75 + 0.25 * Math.sin(now * 0.006 + t.offset);
                        const fy = t.y - t.h - 8;
                        const R = 78 + flicker*12; // нормализовано: было 130+26 — пятно заливало три клетки дороги
                        // световое пятно на земле вокруг основания
                        const gp = ctx.createRadialGradient(t.x, t.y, 4, t.x, t.y, R*0.75);
                        gp.addColorStop(0, `rgba(255,170,70,${0.14 + flicker*0.05})`);
                        gp.addColorStop(1, 'rgba(255,120,20,0)');
                        ctx.fillStyle = gp;
                        ctx.beginPath(); ctx.ellipse(t.x, t.y, R*0.75, R*0.4, 0, 0, 2*Math.PI); ctx.fill();
                        // сияние пламени
                        const g = ctx.createRadialGradient(t.x, fy, 4, t.x, fy, R);
                        g.addColorStop(0, `rgba(255,200,90,${0.26 + flicker*0.08})`);
                        g.addColorStop(0.5, 'rgba(255,140,30,0.09)');
                        g.addColorStop(1, 'rgba(255,120,20,0)');
                        ctx.fillStyle = g;
                        ctx.beginPath(); ctx.arc(t.x, fy, R, 0, 2*Math.PI); ctx.fill();
                    });
                    const eg = ctx.createRadialGradient(end.x, end.y, 6, end.x, end.y, 140);
                    eg.addColorStop(0, 'rgba(180,60,255,0.25)');
                    eg.addColorStop(1, 'rgba(120,20,200,0)');
                    ctx.fillStyle = eg;
                    ctx.beginPath(); ctx.arc(end.x, end.y, 140, 0, 2*Math.PI); ctx.fill();
                    ctx.restore();
                }
                if ((activeMod && activeMod.id === 'fog') || TD_MAP.fog.always) {
                    fogBanks.forEach(f => {
                        const a = 0.10 + 0.05 * Math.sin(f.ph);
                        const g = ctx.createRadialGradient(f.x, f.y, f.r*0.2, f.x, f.y, f.r);
                        g.addColorStop(0, `rgba(200,205,220,${a})`);
                        g.addColorStop(1, 'rgba(200,205,220,0)');
                        ctx.fillStyle = g;
                        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 2*Math.PI); ctx.fill();
                    });
                }
            }
            // баннер модификатора волны
            effects.forEach(ef => {
                if (ef.type !== 'modBanner') return;
                const t = 1 - ef.timer/ef.maxTimer;
                const a = t < 0.15 ? t/0.15 : (t > 0.8 ? (1-t)/0.2 : 1);
                ctx.save();
                ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.font = "92px 'Ruslan Display', 'Grenze Gotisch', serif"; // Ruslan предзагружен и знает кириллицу — УРАГАН не падает в serif
                ctx.fillStyle = `rgba(255,60,40,${a*0.85})`;
                ctx.shadowColor = 'rgba(255,0,0,0.8)'; ctx.shadowBlur = 30;
                ctx.fillText(ef.text, VW/2, VH*0.32);
                if (ef.sub) {
                    ctx.font = "600 30px 'Grenze Gotisch', serif";
                    ctx.shadowBlur = 8;
                    ctx.fillStyle = `rgba(255,220,180,${a*0.9})`;
                    ctx.fillText(ef.sub.trim(), VW/2, VH*0.32 + 58);
                }
                ctx.restore();
            });
            // виньетка — CSS (inset box-shadow на рамке): канвас-дубль темнил края дважды,
            // а при панораме уезжал вместе с картой
            if (gameOver) {
                ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(0,0,VW,VH);
                // кириллический дисплейный шрифт вместо ненагруженного Cinzel
                ctx.font = "48px 'Ruslan Display', serif"; ctx.fillStyle = '#ff3333'; ctx.textAlign = 'center'; ctx.fillText('ПОРАЖЕНИЕ', VW/2, VH/2);
            }
            ctx.restore();
        }

        let lastTime = 0, frames = 0; // frames — счётчик кадров (тесты: жив ли цикл)
        function loop(ts) {
            if (!lastTime) lastTime = ts;
            frames++;
            let dt = Math.min(CFG.timing.dtCap, (ts - lastTime)/1000);
            lastTime = ts;
            if (!paused && !gameOver && !victory) {
                const eDt = dt * gameSpeed;
                if (lightningCD>0) lightningCD -= eDt; if (frostCD>0) frostCD -= eDt; if (fireRainCD>0) fireRainCD -= eDt;
                if (waveActive) { mana = Math.min(maxMana, mana + manaRegen * eDt); waveElapsed += eDt; }
                // Спавн по игровому времени: останавливается на паузе,
                // масштабируется ускорением, сбрасывается рестартом
                if (waveActive && !waveSpawningComplete) {
                    spawnClock += eDt;
                    while (spawnQueue.length && spawnQueue[0].t <= spawnClock) {
                        const item = spawnQueue.shift();
                        if (item.boss !== undefined) { enemies.push(new Enemy(item.boss, waveNum, true)); screenShake = Math.max(screenShake, CFG.timing.bossShake); playBossSpawn(); }
                        else enemies.push(new Enemy(item.type, waveNum));
                    }
                    if (!spawnQueue.length) waveSpawningComplete = true;
                }
                // Авто-старт следующей волны
                if (autoTimer >= 0) { autoTimer -= eDt; if (autoTimer < 0) { autoTimer = -1; if (autoStart && !waveActive) startWave(); } }
                // Reset speed boosts + auras: раз в auraTick кадров, квадрат
                // расстояния вместо Math.hypot (hypot заметно дороже, граница
                // круга идентична)
                if (--auraTick <= 0) {
                    auraTick = 6;
                    enemies.forEach(e => { e.speedBoost = 1; });
                    enemies.forEach(e => {
                        if (e.auraSpeed && e.alive) {
                            const r2 = e.auraRadius * e.auraRadius;
                            enemies.forEach(o => {
                                if (o !== e && o.alive) {
                                    const dx = e.x-o.x, dy = e.y-o.y;
                                    if (dx*dx + dy*dy < r2) o.speedBoost = Math.max(o.speedBoost, e.auraSpeed);
                                }
                            });
                        }
                    });
                }
                enemies.forEach(e=>e.update(eDt)); enemies = enemies.filter(e=>e.alive);
                // Apply buffer tower auras
                towers.forEach(t => { t.buffMult = 1; });
                towers.forEach(b => {
                    if (b.type === 'buffer') {
                        const bx = (b.col+0.5)*CELL, by = (b.row+0.5)*CELL;
                        const cfg = b.cfg;
                        const r2 = cfg.auraRadius * cfg.auraRadius;
                        towers.forEach(t => {
                            if (t !== b) {
                                const dx = (t.col+0.5)*CELL - bx, dy = (t.row+0.5)*CELL - by;
                                if (dx*dx + dy*dy <= r2) t.buffMult = Math.max(t.buffMult, 1 + cfg.auraBuff);
                            }
                        });
                    }
                });
                towers.forEach(t=>t.update(eDt, enemies));
                projectiles.forEach(p=>p.update(eDt)); projectiles = projectiles.filter(p=>p.alive);
                // истёкшие метеоры ОГНЕННОГО ДОЖДЯ оставляют след: ударная волна,
                // сноп искр и клуб дыма на месте падения (спавн после прохода —
                // новые эффекты не обрабатываются в этом же тике)
                const deadFx = [];
                effects.forEach(e=>{ e.timer-=eDt; if (e.timer<=0 && e.type==='fireballFall') deadFx.push(e); });
                effects = effects.filter(e=> e.timer>0);
                deadFx.forEach(ef => {
                    effects.push({type:'meteorImpact', x:ef.x, y:ef.targetY, timer:0.35, maxTimer:0.35});
                    for (let i=0;i<6;i++) { const a=Math.random()*Math.PI*2, s=60+Math.random()*120; particles.push({x:ef.x, y:ef.targetY, vx:Math.cos(a)*s, vy:Math.sin(a)*s*0.6-40, life:0.45+Math.random()*0.3, color:Math.random()<0.7?'#ff7700':'#ffcc33'}); }
                    for (let i=0;i<3;i++) particles.push({x:ef.x+(Math.random()-0.5)*14, y:ef.targetY-Math.random()*8, vx:(Math.random()-0.5)*16, vy:-30-Math.random()*22, life:0.7+Math.random()*0.4, color:'rgba(90,70,62,0.55)'});
                });
                particles = particles.filter(p=>{ p.life-=eDt; p.x+=p.vx*eDt; p.y+=p.vy*eDt; if (p.g) p.vy += p.g*eDt; return p.life>0; });
                if (TD_THEME.weather && TD_THEME.weather.snow) snowflakes.forEach(f => { f.x += f.vx*eDt; f.y += f.vy*eDt; if (f.y > VH+4) { f.y = -6; f.x = Math.random()*VW; } if (f.x > VW+4) f.x = -4; else if (f.x < -4) f.x = VW+4; });
                if (particles.length > PARTICLE_CAP) particles.splice(0, particles.length - PARTICLE_CAP); // старые — под нож
                decals = decals.filter(d=>{ d.timer -= eDt; return d.timer > 0; });
                floatingTexts = floatingTexts.filter(t => { t.y += t.vy * eDt; t.life -= eDt; return t.life > 0; });
                if (screenShake > 0) screenShake -= eDt;
                totalPlayTime += eDt;
                // дрейф тумана
                fogBanks.forEach(f => {
                    f.x += f.vx * eDt; f.y += f.vy * eDt; f.ph += eDt;
                    if (f.x < -f.r) f.x = VW + f.r; if (f.x > VW + f.r) f.x = -f.r;
                    if (f.y < -f.r) f.y = VH + f.r; if (f.y > VH + f.r) f.y = -f.r;
                });
                checkWaveEnd();
                if (Math.random()<0.3) particles.push({x:Math.random()*VW, y:VH, vx:(Math.random()-0.5)*5, vy:-12-Math.random()*22, life:2+Math.random()*3, color:'rgba(255,100,100,0.06)'});
                if (gameOver && document.getElementById('victory-overlay').style.display === 'none') {
                    document.getElementById('victory-overlay').style.display = 'flex';
                    document.getElementById('overlay-title').textContent = 'ПОРАЖЕНИЕ';
                    showEndStats();
                    playDefeat();
                }
            }
            // Страховка: исключение в отрисовке или HUD НЕ должно убивать цикл —
            // иначе поле навсегда чёрное/застывшее (resize очистил буфер, никто не
            // перерисовал). Логируем и продолжаем кадр за кадром.
            try { drawScene(performance.now()); }
            catch (err) { console.error('drawScene:', err); }
            try { updateUI(); }
            catch (err) { console.error('updateUI:', err); }
            requestAnimationFrame(loop);
        }

        if (loadGame() && lives > 0) { /* сейв жив */ } else resetGame(); // сейв с lives<=0 — мёртвый, начинаем заново
        setHpNumbers(showHpNumbers); // тумблер цифр HP — из настроек
        // отладочный доступ к состоянию (для тестов)
        window.__TD = { get state() { return { enemies: enemies.length, alive: enemies.filter(e=>e.alive).length, queue: spawnQueue.length, clock: spawnClock, frames, waveActive, waveSpawningComplete, wave: waveNum, lives, gold, kills: stats.enemiesKilled, speed: gameSpeed, paused, gameOver, victory, decals: decals.length, pos: enemies.slice(0,5).map(e=>[e.x|0, e.y|0, e.alive?1:0]), tw: towers.map(t=>[t.col,t.row,t.type]), hpNum: showHpNumbers }; }, spawn(n, type) { for (let i=0; i<(n||10); i++) enemies.push(new Enemy(type||1, waveNum)); },
            // визуальный чек спеллов (scripts/spell_visual_check.py): принудительный
            // каст без маны/кд, счётчики эффектов и замороженных
            cast(name) { mana = TD_BALANCE.mana.max; lightningCD = 0; frostCD = 0; fireRainCD = 0;
                if (name === 'lightning') castLightning(); else if (name === 'frost') castFrost(); else if (name === 'fire') castFireRain(); },
            fx(type) { return type ? effects.filter(e => e.type === type).length : effects.length; },
            frozenCount() { return enemies.filter(e => e.frozen).length; },
            zoomState() { return { zoom, panX: Math.round(panX), panY: Math.round(panY), panZoom }; },
            // хуки замера баланса (scripts/wave_run.py): стройка/апгрейд без кликов мыши
            build(col, row, type) {
                if (!towerDefs[type]) return 'no-type';
                if (pathSet.has(col + ',' + row)) return 'path';
                if (towers.some(t => t.col === col && t.row === row)) return 'busy';
                if (gold < towerDefs[type].cost) return 'gold';
                gold -= towerDefs[type].cost;
                towers.push(new Tower(col, row, type));
                return true;
            },
            up(col, row) {
                const t = towers.find(tw => tw.col === col && tw.row === row);
                if (!t) return 'no-tower';
                const c = t.upgradeCost();
                if (c === null) return 'max';
                if (gold < c) return 'gold';
                gold -= c; t.level++;
                return true;
            },
            setGold(n) { gold = n; },
            setWave(n) { waveNum = n; },
            setSpeed(n) { gameSpeed = n; document.getElementById('speed-btn').innerHTML = speedBtnLabel(); }
        };
        requestAnimationFrame(loop);
    })();
