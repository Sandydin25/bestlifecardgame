/* Going from one game to another.

   Leaving: a cover in the next game's own style closes over the page and comes to rest.
   Arriving: the next page starts under exactly the same picture, waits until it can really move
   (fonts in, 3D warmed up, frames arriving on time), then the cover turns into that page. The big
   name on the cover glides into the page's own title and becomes it.

   Two rules keep it clean. A cover at rest is solid from edge to edge, and past them, so nothing can
   show through. And the page only changes while the picture is still, so the change can't be seen.
   Names and characters are drawn as shapes, not text, so no font has to load first.

   Loaded in <head>, before anything is drawn. BLTravel.go(url) leaves. The rest is automatic. */
(function () {
  'use strict';
  const root = document.documentElement, KEY = 'bl-travel', FAR = 400; // how far past the screen a cover reaches
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const gameOf = (path) => (/\/onguard\/?$/.test(path) ? 'og' : /\/stactactoe\/?$/.test(path) ? 'stt' : /\/mastermaze\/?$/.test(path) ? 'mm' : /\/(index\.html)?$/.test(path) ? 'bl' : null);
  const here = gameOf(location.pathname.replace(/index\.html$/, ''));
  const GROUND = { bl: '#3b3d92', og: '#ff2a3d', stt: '#121316', mm: '#e2651e' };
  const OUT = 'cubic-bezier(.16,1,.3,1)', IN_OUT = 'cubic-bezier(.7,0,.16,1)', FALL = 'cubic-bezier(.5,0,.9,.55)';
  const NAMES = {
    bl: { w: 3461.0, d: 'M38.1 0V-859.4H271Q364.7 -859.4 407.5 -813.7Q450.2 -768.1 450.2 -663.1V-625.5Q450.2 -564.9 428.5 -527.3Q406.7 -489.7 362.3 -478Q420.4 -463.4 440.2 -409.4Q460 -355.5 460 -277.8Q460 -194.3 444.3 -131.8Q428.7 -69.3 387.7 -34.7Q346.7 0 271 0ZM206.1 -535.6H241.2Q265.1 -535.6 272 -554.2Q278.8 -572.8 278.8 -598.6V-685.1Q278.8 -726.6 242.2 -726.6H206.1ZM223.1 -151.4Q290 -151.4 290 -214.8V-322.3Q290 -358.9 279.1 -380.1Q268.1 -401.4 237.8 -401.4H206.1V-152.3Q216.8 -151.4 223.1 -151.4ZM521.6 0V-859.4H865.4V-693.4H696.4V-525.9H858.5V-364.3H696.4V-167.5H876.6V0ZM1142.3 7.8Q1024.6 7.8 972.6 -50.8Q920.6 -109.4 920.6 -237.3V-321.3H1090.6V-213.9Q1090.6 -184.1 1099.6 -167.2Q1108.6 -150.4 1131.1 -150.4Q1154.5 -150.4 1163.6 -164.1Q1172.6 -177.7 1172.6 -209Q1172.6 -248.5 1164.8 -275.1Q1157 -301.8 1137.7 -325.9Q1118.4 -350.1 1084.2 -382.3L1007.1 -455.6Q920.6 -537.1 920.6 -642.1Q920.6 -752 971.7 -809.6Q1022.7 -867.2 1119.4 -867.2Q1237.5 -867.2 1287.1 -804.2Q1336.7 -741.2 1336.7 -612.8H1161.9V-671.9Q1161.9 -689.5 1151.8 -699.2Q1141.8 -709 1124.7 -709Q1104.2 -709 1094.7 -697.5Q1085.2 -686 1085.2 -668Q1085.2 -649.9 1095 -628.9Q1104.7 -607.9 1133.5 -580.6L1232.7 -485.4Q1262.4 -457 1287.3 -425.5Q1312.2 -394 1327.4 -352.3Q1342.5 -310.5 1342.5 -250.5Q1342.5 -129.4 1297.8 -60.8Q1253.2 7.8 1142.3 7.8ZM1478.4 0V-694.3H1376.3V-859.4H1752.3V-694.3H1650.3V0ZM2044.5 0V-859.4H2216.4V-146.5H2393.2V0ZM2439.2 0V-859.4H2605.2V0ZM2678.6 0V-859.4H3022.3V-691.9H2851.4V-555.2H3013.5V-389.6H2851.4V0ZM3082.5 0V-859.4H3426.2V-693.4H3257.3V-525.9H3419.4V-364.3H3257.3V-167.5H3437.5V0Z' },
    on: { w: 961.0, d: 'M23 -172Q23 -182 25 -206L61 -494Q73 -592 138.5 -650Q204 -708 302 -708Q390 -708 441.5 -659.5Q493 -611 493 -528Q493 -518 491 -494L456 -206Q444 -108 378 -50Q312 8 214 8Q125 8 74 -40.5Q23 -89 23 -172ZM273 -198 310 -502Q312 -523 305 -535Q298 -547 283 -547Q267 -547 256.5 -535Q246 -523 244 -502L207 -198Q206 -194 206 -187Q206 -171 213.5 -162Q221 -153 234 -153Q249 -153 259.5 -165Q270 -177 273 -198ZM847 -700H998Q1005 -700 1008.5 -696Q1012 -692 1011 -685L928 -15Q927 -8 923 -4Q919 0 912 0H739Q727 0 725 -13L687 -320Q687 -323 685 -323Q683 -323 683 -320L647 -15Q646 -8 641.5 -4Q637 0 631 0H479Q473 0 469.5 -4Q466 -8 467 -15L549 -685Q550 -692 554.5 -696Q559 -700 565 -700H736Q748 -700 750 -687L789 -378Q789 -375 791 -376Q793 -377 794 -379L830 -685Q831 -692 835.5 -696Q840 -700 847 -700Z' },
    guard: { w: 2320.0, d: 'M22 -165Q22 -174 24 -196L62 -505Q73 -598 138 -653Q203 -708 299 -708Q386 -708 437.5 -661Q489 -614 489 -534Q489 -523 487 -503L483 -470Q480 -455 466 -455H313Q306 -455 302.5 -459Q299 -463 300 -470L305 -505Q307 -524 300 -535.5Q293 -547 280 -547Q266 -547 256 -535.5Q246 -524 244 -505L206 -195Q204 -176 211 -164.5Q218 -153 231 -153Q245 -153 254.5 -164.5Q264 -176 266 -195L273 -245Q273 -250 268 -250H260Q253 -250 249.5 -254Q246 -258 247 -265L261 -380Q262 -387 266.5 -391Q271 -395 277 -395H459Q466 -395 469.5 -391Q473 -387 472 -380L449 -196Q438 -103 372.5 -47.5Q307 8 211 8Q123 8 72.5 -38.5Q22 -85 22 -165ZM481 -173Q481 -184 483 -208L542 -685Q543 -692 547.5 -696Q552 -700 558 -700H712Q718 -700 721.5 -696Q725 -692 724 -685L664 -190Q662 -173 668 -163Q674 -153 687 -153Q700 -153 708.5 -163Q717 -173 719 -190L780 -685Q781 -692 785 -696Q789 -700 796 -700H949Q956 -700 959.5 -696Q963 -692 962 -685L903 -208Q895 -144 863 -95Q831 -46 780 -19Q729 8 667 8Q581 8 531 -41Q481 -90 481 -173ZM1189 -14 1187 -90Q1188 -92 1186 -93.5Q1184 -95 1182 -95H1095Q1090 -95 1088 -90L1069 -14Q1066 0 1052 0H900Q885 0 889 -16L1109 -687Q1113 -700 1127 -700H1304Q1318 -700 1319 -687L1374 -16V-14Q1374 0 1359 0H1202Q1188 0 1189 -14ZM1132 -239H1179Q1182 -239 1184 -244L1180 -429Q1180 -433 1177.5 -432.5Q1175 -432 1175 -429L1129 -244Q1127 -239 1132 -239ZM1653 -13 1624 -265Q1624 -269 1621 -269Q1617 -269 1617 -264L1586 -15Q1585 -8 1580.5 -4Q1576 0 1570 0H1416Q1410 0 1406.5 -4Q1403 -8 1404 -15L1486 -685Q1487 -692 1491.5 -696Q1496 -700 1502 -700H1721Q1801 -700 1847.5 -649Q1894 -598 1894 -514Q1894 -490 1892 -477Q1885 -422 1861 -378.5Q1837 -335 1799 -308Q1794 -305 1796 -301L1839 -17V-13Q1839 -7 1835 -3.5Q1831 0 1825 0H1667Q1655 0 1653 -13ZM1655 -539Q1650 -539 1650 -534L1635 -417Q1635 -412 1640 -412H1653Q1677 -412 1693.5 -433Q1710 -454 1710 -491Q1710 -514 1699 -526.5Q1688 -539 1669 -539ZM1869 -15 1951 -685Q1952 -692 1956.5 -696Q1961 -700 1967 -700H2158Q2247 -700 2299.5 -653.5Q2352 -607 2352 -529Q2352 -520 2350 -500L2313 -200Q2306 -141 2273.5 -95.5Q2241 -50 2188.5 -25Q2136 0 2072 0H1881Q1875 0 1871.5 -4Q1868 -8 1869 -15ZM2074 -161 2088 -162Q2104 -163 2116.5 -177Q2129 -191 2133 -213L2166 -488L2167 -499Q2167 -518 2158 -528.5Q2149 -539 2134 -539H2120Q2115 -539 2115 -534L2070 -166Q2068 -161 2074 -161Z' },
    master: { w: 5397.0, d: 'M1215 -750V0H970V-653L1017 -647L765 0H510L258 -644L305 -651V0H60V-750H459L683 -139H594L816 -750ZM1478 -126V-331H1989V-126ZM1910 -750 2239 0H1964L1705 -636H1771L1512 0H1237L1566 -750ZM2198 -247H2460Q2464 -225 2483 -209.5Q2502 -194 2535 -185.5Q2568 -177 2614 -177Q2674 -177 2707.5 -189Q2741 -201 2741 -228Q2741 -246 2722 -258.5Q2703 -271 2644 -275L2520 -283Q2351 -294 2276 -355Q2201 -416 2201 -516Q2201 -600 2249 -656Q2297 -712 2383.5 -740Q2470 -768 2586 -768Q2699 -768 2786.5 -736.5Q2874 -705 2925.5 -648Q2977 -591 2982 -515H2720Q2717 -533 2700.5 -546Q2684 -559 2654 -566Q2624 -573 2581 -573Q2526 -573 2494.5 -562Q2463 -551 2463 -526Q2463 -509 2481.5 -497Q2500 -485 2553 -481L2693 -472Q2803 -465 2871 -439.5Q2939 -414 2970.5 -369Q3002 -324 3002 -258Q3002 -175 2953 -113Q2904 -51 2815.5 -16.5Q2727 18 2609 18Q2487 18 2395 -15Q2303 -48 2251.5 -108Q2200 -168 2198 -247ZM3265 -639H3523V0H3265ZM2995 -750H3793V-520H2995ZM4508 -464V-286H3943V-464ZM4120 -375 4074 -96 3976 -204H4545V0H3819L3874 -375L3819 -750H4540V-546H3976L4074 -654ZM4794 -429H5046Q5084 -429 5105 -447Q5126 -465 5126 -499Q5126 -533 5105 -551Q5084 -569 5046 -569H4758L4874 -685V0H4616V-750H5086Q5176 -750 5243.5 -718.5Q5311 -687 5348.5 -631Q5386 -575 5386 -499Q5386 -425 5348.5 -368.5Q5311 -312 5243.5 -281Q5176 -250 5086 -250H4794ZM4882 -351H5167L5416 0H5121Z' },
    maze: { w: 3760.0, d: 'M1215 -750V0H970V-653L1017 -647L765 0H510L258 -644L305 -651V0H60V-750H459L683 -139H594L816 -750ZM1478 -126V-331H1989V-126ZM1910 -750 2239 0H1964L1705 -636H1771L1512 0H1237L1566 -750ZM2231 0V-183L2680 -598L2874 -553H2234V-751H2972V-568L2524 -153L2358 -198H2975V0ZM3712 -464V-286H3147V-464ZM3324 -375 3278 -96 3180 -204H3749V0H3023L3078 -375L3023 -750H3744V-546H3180L3278 -654Z' },
  };
  const SMILEY = '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"> <defs><radialGradient id="tvg" cx=".37" cy=".26" r=".78"><stop stop-color="#fff59a"/><stop offset=".34" stop-color="#ffe31a"/><stop offset=".76" stop-color="#ffca12"/><stop offset="1" stop-color="#f48a08"/></radialGradient> <clipPath id="tvc"><circle cx="50" cy="49" r="39.300"/></clipPath></defs>  <g transform="translate(0 0)"> <circle cx="50" cy="49" r="40" fill="url(#tvg)"/> <g fill="#fff" transform="translate(0.00 0.00) rotate(0.00 50 49)"><ellipse cx="32" cy="25" rx="8.500" ry="4.200" transform="rotate(-34 32 25)" opacity=".65"/><circle cx="22" cy="34" r="2.200" opacity=".58"/></g> <g clip-path="url(#tvc)"> <ellipse rx="6.200" ry="3.800" fill="#ff7d54" transform="translate(25.83 56.63) scale(0.788 0.982)" opacity="0.25"/><ellipse rx="6.200" ry="3.800" fill="#ff7d54" transform="translate(74.17 56.63) scale(0.788 0.982)" opacity="0.25"/> <g transform="translate(38.11 43.02) scale(0.954 0.989)"><rect x="-5" y="-9.500" width="10" height="19" rx="5" fill="#1f1d4f"/><circle cx="-1.300" cy="-5.400" r="1.950" fill="#fff" opacity=".92"/><circle cx="1.600" cy="4.600" r="1" fill="#fff" opacity=".35"/></g><g transform="translate(61.89 43.02) scale(0.954 0.989)"><rect x="-5" y="-9.500" width="10" height="19" rx="5" fill="#1f1d4f"/><circle cx="-1.300" cy="-5.400" r="1.950" fill="#fff" opacity=".92"/><circle cx="1.600" cy="4.600" r="1" fill="#fff" opacity=".35"/></g>  <g transform="translate(50.00 59.02) scale(1.000 0.968)"><path fill="#1f1d4f" stroke="#1f1d4f" stroke-width="4.200" stroke-linejoin="round" stroke-linecap="round" d="M-13.50 0.00L-11.57 0.42L-9.64 0.78L-7.71 1.08L-5.79 1.31L-3.86 1.47L-1.93 1.57L0.00 1.60L1.93 1.57L3.86 1.47L5.79 1.31L7.71 1.08L9.64 0.78L11.57 0.42L13.50 0.00L13.50 0.00L11.57 7.60L9.64 11.14L7.71 13.62L5.79 15.38L3.86 16.58L1.93 17.27L0.00 17.50L-1.93 17.27L-3.86 16.58L-5.79 15.38L-7.71 13.62L-9.64 11.14L-11.57 7.60L-13.50 0.00Z"/><path fill="#ff7d6b" d="M-7.56 13.38L-5.67 15.07L-3.78 16.21L-1.89 16.88L0.00 17.10L1.89 16.88L3.78 16.21L5.67 15.07L7.56 13.38L7.56 13.38L5.67 12.29L3.78 11.44L1.89 10.92L0.00 10.74L-1.89 10.92L-3.78 11.44L-5.67 12.29L-7.56 13.38Z"/></g> </g> </g></svg>';

  const css = document.createElement('style');
  css.textContent = `
.tv{position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483000;pointer-events:auto;touch-action:none;contain:layout style;direction:ltr}
.tv *{position:absolute;left:0;top:0;box-sizing:border-box}
.tv svg{overflow:visible;width:1px;height:1px}.tv svg *{position:static}
.tv .m{will-change:transform;transform-origin:0 0}
html.tv-hold body *,html.tv-hold body ::before,html.tv-hold body ::after{animation-play-state:paused!important}
html.tv-title .home h1,html.tv-title #menuSmileyIco,html.tv-title #title .lg,html.tv-title #heroMark,html.tv-title #titleScreen .mark{visibility:hidden!important}
html.tv-same .home h1,html.tv-same #titleScreen .t-brand,html.tv-same #title .lg,html.tv-same #heroMark *,html.tv-same #titleScreen .mark span{animation:none!important;stroke-dashoffset:0!important}
/* the logo is already there, so the rest of On Guard's title needn't wait for it */
html.tv-same #title .tagline{animation-delay:.22s}html.tv-same #title .menu>*{animation-delay:calc(.24s + var(--k,0)*.06s)}
html.tv-same #title .menu>:nth-child(2){--k:1}html.tv-same #title .menu>:nth-child(3){--k:2}html.tv-same #title .menu>:nth-child(4){--k:3}html.tv-same #title .credit{animation-delay:.5s}`;
  document.head.append(css);

  /* ------------------------------------------------------------ drawing */
  const el = (parent, cls, style, html) => {
    const e = document.createElement('div');
    if (cls) e.className = cls;
    if (style) e.style.cssText = style;
    if (html) e.innerHTML = html;
    if (parent) parent.append(e);
    return e;
  };
  /** a name, `size` px tall type, its baseline starting at x, y. ink: [[dx, dy, color] …] in ems, back to front */
  const name = (parent, id, size, x, y, ink) => {
    const e = el(parent, 'm', '', `<svg>${ink.map(([dx, dy, c]) => `<path transform="translate(${(dx * size).toFixed(2)} ${(dy * size).toFixed(2)}) scale(${size / 1000})" d="${NAMES[id].d}" fill="${c}"/>`).join('')}</svg>`);
    e._at = { x, y, size };
    e.style.transform = `translate(${x}px,${y}px)`;
    return e;
  };
  /** a round thing, d px across, centred on x, y. Two layers: the outer one travels, the inner one squashes. */
  const ball = (parent, d, x, y, svg) => {
    const e = el(parent, 'm', '', `<div class="m" style="width:${d}px;height:${d}px;left:${-d / 2}px;top:${-d / 2}px;transform-origin:50% 90%">${svg.replace('<svg ', `<svg style="width:${d}px;height:${d}px" `)}</div>`);
    e._at = { x, y, d };
    e.style.transform = `translate(${x}px,${y}px)`;
    return e;
  };
  const orb = (id, stops, extra = '') => `<svg viewBox="0 0 100 100"><defs><radialGradient id="tv-${id}" cx=".36" cy=".28" r=".8">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient></defs><circle cx="50" cy="50" r="49" fill="url(#tv-${id})"/><ellipse cx="33" cy="24" rx="13" ry="7" transform="rotate(-34 33 24)" fill="#fff" opacity=".7"/>${extra}</svg>`;
  const STEEL = orb('steel', [[0, '#ffffff'], [0.3, '#c9cfd8'], [0.62, '#6b7280'], [0.86, '#22262e'], [1, '#6d7683']]);
  const collar = '<ellipse cx="50" cy="6" rx="17" ry="6" fill="#f2eee4"/><ellipse cx="50" cy="5.500" rx="10.500" ry="3.400" fill="#1b1c20"/>';
  const ORANGE = orb('orange', [[0, '#ffa877'], [0.35, '#ff5a0a'], [0.8, '#e04300'], [1, '#8f2a00']], collar);
  const YELLOW = orb('yellow', [[0, '#fff3a0'], [0.35, '#ffdc14'], [0.8, '#dcb400'], [1, '#806600']], collar);
  const BLACK = orb('black', [[0, '#77777d'], [0.22, '#2c2c30'], [0.7, '#0a0a0b'], [1, '#2a2a2e']]);

  const anim = (e, frames, o) => e.animate(frames, Object.assign({ fill: 'both', easing: OUT }, o));
  const go2 = (x, y, rest = '') => `translate(${x}px,${y}px)${rest ? ' ' + rest : ''}`;
  /** a drop that lands and gives: for the inner layer of a ball */
  const squash = (e, delay) => anim(e.firstElementChild, [{ transform: 'scale(.96,1.06)' }, { transform: 'scale(1.16,.82)', offset: 0.22, easing: 'ease-out' }, { transform: 'scale(.95,1.07)', offset: 0.52 }, { transform: 'scale(1.03,.97)', offset: 0.78 }, { transform: 'none' }], { duration: 250, delay, easing: 'ease-in-out' });

  /* ------------------------------------------------------------ where the page's own title is */
  /** type size, left edge and baseline of a line of real text */
  function lineOf(e) {
    if (!e) return null;
    const text = [...e.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
    if (!text) return null;
    const probe = document.createElement('i');
    probe.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;animation:none';
    e.insertBefore(probe, text);
    const y = probe.getBoundingClientRect().bottom;
    probe.remove();
    const range = document.createRange();
    range.selectNodeContents(text);
    const r = range.getBoundingClientRect();
    return r.width && r.bottom > -50 ? { x: r.left, y, size: parseFloat(getComputedStyle(e).fontSize) } : null;
  }
  const $ = (q) => document.querySelector(q);
  const fly = (e, to, o) => {
    if (!to) return anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 });
    const a = e._at, k = to.size ? to.size / a.size : to.d / a.d;
    return anim(e, [{ transform: go2(a.x, a.y) }, { transform: go2(to.x, to.y, `scale(${k})`) }], Object.assign({ duration: 620, easing: IN_OUT }, o));
  };

  /* ------------------------------------------------------------ the four covers
     draw() lays the cover out at rest. close() brings it there. open() takes it away and says when the
     title has landed. Everything is measured from the same width and height on both pages. */
  const CARDS = ['#ec3319', '#f68a0c', '#3e9d37', '#83b5e2', '#8550ab'];
  const COVERS = {
    /* Best Life: a hand of cards sweeps across, and Smiley drops in on top of the name */
    bl: {
      draw(c, W, H) {
        const lean = Math.max(70, W * 0.16), wide = W + 2 * lean + 2 * FAR;
        c.sheets = CARDS.concat(GROUND.bl).map((col) => el(c, 'm', `left:${-lean - FAR}px;top:${-FAR}px;width:${wide}px;height:${H + 2 * FAR}px;background:${col};clip-path:polygon(${lean}px 0,100% 0,calc(100% - ${lean}px) 100%,0 100%)`));
        const d = Math.min(W * 0.44, H * 0.3, 230), size = Math.min(W * 0.215, H * 0.17, 140), gap = size * 0.3, tall = d + gap + size * 0.86;
        c.name = name(c, 'bl', size, W / 2 - (NAMES.bl.w * size) / 2000, H / 2 + tall / 2, [[0.035, 0.07, '#151448'], [0, 0.033, '#f2b517'], [0, 0, '#ffe31a']]);
        c.face = ball(c, d, W / 2, H / 2 - tall / 2 + d / 2, SMILEY);
        c.lead = c.face;
      },
      close(c, W, H) {
        const run = W + 2 * Math.max(70, W * 0.16) + FAR;
        const all = c.sheets.map((s, i) => anim(s, [{ transform: `translateX(${run}px)` }, { transform: 'none' }], { duration: 470, delay: i * 38, easing: IN_OUT }));
        const n = c.name._at, f = c.face._at;
        all.push(anim(c.name, [{ transform: go2(n.x, n.y + n.size * 0.7), opacity: 0 }, { transform: go2(n.x, n.y - n.size * 0.07), opacity: 1, offset: 0.62 }, { transform: go2(n.x, n.y) }], { duration: 320, delay: 330 }));
        all.push(anim(c.face, [{ transform: go2(f.x, -f.d) }, { transform: go2(f.x, f.y) }], { duration: 250, delay: 260, easing: FALL }), squash(c.face, 510));
        return all;
      },
      open(c, W) {
        const run = W + 2 * Math.max(70, W * 0.16) + FAR;
        c.sheets.slice().reverse().forEach((s, i) => anim(s, [{ transform: 'none' }, { transform: `translateX(${-run}px)` }], { duration: 560, delay: i * 42, easing: IN_OUT }));
        const ico = $('#menuSmileyIco'), r = ico && ico.getBoundingClientRect(), a = c.face._at;
        const spot = r && r.width && r.bottom > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2, d: ico.offsetWidth } : null;
        if (spot) anim(c.face, [{ transform: go2(a.x, a.y) }, { transform: go2((a.x + spot.x) / 2, Math.min(a.y, spot.y) - a.d * 0.3, `rotate(-7deg) scale(${(1 + spot.d / a.d) / 2})`), offset: 0.45, easing: 'ease-in' }, { transform: go2(spot.x, spot.y, `rotate(6deg) scale(${spot.d / a.d})`) }], { duration: 660, delay: 50, easing: 'ease-out' });
        else fly(c.face, null);
        fly(c.name, lineOf($('.home h1')), { duration: 640, delay: 40 });
        return 720;
      },
      land() { // the real Smiley takes over mid-landing
        const f = $('#menuSmileyIco bl-face');
        if (f && f.pose && f.d) { f.pose(); f.d.squash = -5; if (f.react) f.react('happy', 900); }
      },
    },
    /* On Guard: red and blue slam together with the marble caught between them, then shrink into the logo */
    og: {
      draw(c, W, H) {
        const tip = Math.min(W * 0.2, 130), slope = Math.min(W * 0.09, 70), wide = W + FAR + tip + 14; // 14: the straight part ends past the edge, never on it
        c.style.background = 'none';
        // the seam leans, and blue runs on underneath red, so the two can't part
        c.blue = el(c, 'm', `left:${-tip - 14}px;top:0;width:${wide}px;height:${H + FAR}px;background:#1f6bff;clip-path:polygon(${tip}px ${H / 2 + slope - 40}px,100% ${H / 2 + slope - 40 - (2 * slope * (W + FAR)) / W}px,100% 100%,${tip}px 100%,0 ${H * 0.75}px)`);
        c.red = el(c, 'm', `left:${-FAR}px;top:${-FAR}px;width:${wide}px;height:${H + 2 * FAR}px;background:#ff2a3d;clip-path:polygon(0 0,calc(100% - ${tip}px) 0,100% ${FAR + H * 0.25}px,calc(100% - ${tip}px) ${FAR + H / 2 - slope}px,${FAR}px ${FAR + H / 2 + slope}px,0 ${FAR + H / 2 + slope}px)`);
        const size = Math.min(W * 0.36, H * 0.27, 250), on = (NAMES.on.w * size) / 1000, guard = (NAMES.guard.w * size) / 1000, cap = size * 0.7;
        const left = Math.max(W * 0.06, W / 2 - guard * 0.54), white = [[0, 0.012, 'rgba(0,0,0,.12)'], [0, 0, '#fff']];
        c.on = name(c, 'on', size, left, H / 2 - size * 0.17 + slope * 0.25, white);
        c.guard = name(c, 'guard', size, Math.min(W - guard - W * 0.05, left + guard * 0.08), H / 2 + size * 0.17 + cap - slope * 0.1, white);
        const d = size * 0.42;
        c.marble = ball(c, d, left + on + d * 0.95, H / 2 - size * 0.17 + slope * 0.25 - d / 2 + 2, STEEL);
        c.lead = c.marble;
      },
      close(c, W) {
        const run = W + FAR, T = 400, o = { duration: T, easing: 'cubic-bezier(.6,0,.35,1)' };
        const m = c.marble._at, hit = T - 60;
        const from = (e, dx) => anim(e, [{ transform: go2(e._at.x + dx, e._at.y) }, { transform: go2(e._at.x - Math.sign(dx) * 9, e._at.y), offset: 0.86 }, { transform: go2(e._at.x, e._at.y) }], { duration: T + 80, easing: 'cubic-bezier(.6,0,.35,1)' });
        return [
          anim(c.red, [{ transform: `translateX(${-run}px)` }, { transform: 'none' }], o), anim(c.blue, [{ transform: `translateX(${run}px)` }, { transform: 'none' }], o),
          from(c.on, -run), from(c.guard, run),
          anim(c.marble, [{ transform: go2(m.x + W * 0.2, -m.d) }, { transform: go2(m.x + W * 0.09, m.y), offset: 0.48, easing: 'ease-out' }, { transform: go2(m.x + W * 0.05, m.y - m.d * 0.55), offset: 0.68, easing: 'ease-in' }, { transform: go2(m.x + W * 0.015, m.y), offset: 0.86, easing: 'ease-out' }, { transform: go2(m.x, m.y) }], { duration: 400, delay: hit - 160, easing: 'ease-in' }),
        ];
      },
      open(c, W, H) {
        const box = (q) => { const e = $(q), r = e && e.getBoundingClientRect(); return r && r.width && r.bottom > 0 ? r : null; };
        const a = box('#title .lg-on'), b = box('#title .lg-guard'), T = 640, o = { duration: T, easing: IN_OUT, fill: 'both' };
        if (!a || !b) { anim(c.red, [{}, { transform: `translateX(${W + FAR}px)` }], o); anim(c.blue, [{}, { transform: `translateX(${-W - FAR}px)` }], o); }
        else {
          // each half of the screen draws in until it is that half of the logo
          const h = a.height, poly = (pts) => `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',')})`, slope = Math.min(W * 0.09, 70);
          for (const e of [c.blue, c.red]) { e.style.cssText = `left:0;top:0;width:${W}px;height:${H}px;background:${e === c.red ? '#ff2a3d' : '#1f6bff'}`; }
          const F = FAR, tip = Math.min(W * 0.2, 130);
          anim(c.red, [
            { clipPath: poly([[-F, -F], [W + 9, -F], [W + tip, H * 0.25], [W + 9, H / 2 - slope], [-F, H / 2 + slope]]) },
            { clipPath: poly([[a.left + h * 0.22, a.top], [a.right - h * 0.52, a.top], [a.right, a.top + h / 2], [a.right - h * 0.52, a.bottom], [a.left, a.bottom]]) }], o);
          anim(c.blue, [
            { clipPath: poly([[-9, H / 2 + slope - 40], [W + F, H / 2 - slope - 40], [W + F, H + F], [-9, H + F], [-tip, H * 0.75]]) },
            { clipPath: poly([[b.left + h * 0.52, b.top], [b.right, b.top], [b.right - h * 0.22, b.bottom], [b.left + h * 0.52, b.bottom], [b.left, b.top + h / 2]]) }], o);
        }
        fly(c.on, lineOf($('#title .lg-on .lg-w')), o); fly(c.guard, lineOf($('#title .lg-guard .lg-w')), o);
        // the marble rolls off and drops onto the board
        const s = box('#titleSlot'), m = c.marble._at;
        if (s) anim(c.marble, [{ transform: go2(m.x, m.y) }, { transform: go2((m.x + s.left + s.width / 2) / 2 + W * 0.05, m.y - m.d * 0.5, 'scale(.62)'), offset: 0.4, easing: 'ease-in' }, { transform: go2(s.left + s.width / 2, s.top + s.height / 2, `scale(${10 / m.d})`), opacity: 1, offset: 0.94 }, { transform: go2(s.left + s.width / 2, s.top + s.height / 2, `scale(${8 / m.d})`), opacity: 0 }], { duration: T, easing: 'ease-out' });
        else fly(c.marble, null);
        return T;
      },
    },
    /* Stac-Tac-Toe: three columns drop, the 1973 mark lands on them, and two spheres stack in its empty corner */
    stt: {
      draw(c, W, H) {
        const w = W / 3, edge = Math.max(10, Math.min(18, W * 0.03)), cols = ['#ff5a0a', '#ffdc14', '#f2eee4'];
        c.cols = [0, 1, 2].map((i) => el(c, 'm', `left:${Math.floor(i * w) - (i ? 1 : FAR)}px;top:${-FAR}px;width:${Math.ceil(w) + 2 + (i === 1 ? 0 : FAR)}px;height:${H + 2 * FAR}px;background:${GROUND.stt};border:solid ${cols[i]};border-width:${edge}px 0`));
        const mw = Math.min(W * 0.66, H * 0.66, 430), k = mw / 400, x = W / 2 - mw / 2, y = H / 2 - (mw * 0.75) / 2, cell = mw / 4;
        const G = { S: 'M52 0H11A11 11 0 0 0 0 11v0A11 11 0 0 0 11 22H41A11 11 0 0 1 52 33v0A11 11 0 0 1 41 44H0', T: 'M0 0H52M26 0V44', A: 'M2 44 19.5 0h13L50 44M10.5 29h31', C: 'M52 0H11A11 11 0 0 0 0 11V33A11 11 0 0 0 11 44H52', O: 'M11 0H41A11 11 0 0 1 52 11V33A11 11 0 0 1 41 44H11A11 11 0 0 1 0 33V11A11 11 0 0 1 11 0Z', E: 'M52 0H11A11 11 0 0 0 0 11V33A11 11 0 0 0 11 44H52M0 22H42' };
        const type = [['S', 0, 0], ['T', 1, 0], ['A', 2, 0], ['C', 3, 0], ['T', 1, 1], ['A', 2, 1], ['C', 3, 1], ['T', 1, 2], ['O', 2, 2], ['E', 3, 2]];
        c.mark = el(c, 'm', '', `<svg><g transform="scale(${k})" fill="none"><g stroke="rgb(242 238 228 / .82)" stroke-width="2.500"><path d="M100 0V300M200 0V300M300 0V300M0 100H400M0 200H400"/></g><g stroke="#f2eee4" stroke-width="9.500" stroke-linejoin="miter" stroke-miterlimit="8">${type.map(([l, a, b]) => `<path transform="translate(${a * 100 + 24} ${b * 100 + 29})" d="${G[l]}"/>`).join('')}</g></g></svg>`);
        c.mark._at = { x, y, size: mw };
        c.mark.style.transform = go2(x, y);
        const d = cell * 0.8;
        c.a = ball(c, d, x + cell / 2, y + cell * 2.5, ORANGE);
        c.b = ball(c, d, x + cell / 2, y + cell * 1.5, YELLOW);
        c.lead = c.b;
      },
      close(c, W, H) {
        const run = H + FAR + 40, m = c.mark._at;
        const all = [0, 2, 1].map((i, n) => anim(c.cols[i], [{ transform: `translateY(${-run}px)` }, { transform: 'translateY(26px)', offset: 0.7, easing: 'ease-out' }, { transform: 'translateY(-9px)', offset: 0.85, easing: 'ease-in-out' }, { transform: 'none' }], { duration: 500, delay: n * 62, easing: 'cubic-bezier(.55,0,.75,.7)' }));
        all.push(anim(c.mark, [{ transform: go2(m.x, m.y - 40), opacity: 0 }, { transform: go2(m.x, m.y + 5), opacity: 1, offset: 0.6 }, { transform: go2(m.x, m.y) }], { duration: 280, delay: 330 }));
        [[c.a, 270], [c.b, 350]].forEach(([b, delay]) => all.push(anim(b, [{ transform: go2(b._at.x, -b._at.d) }, { transform: go2(b._at.x, b._at.y) }], { duration: 200, delay, easing: FALL }), squash(b, delay + 200)));
        return all;
      },
      open(c, W, H) {
        const e = $('#heroMark'), r = e && e.getBoundingClientRect(), run = H + FAR + 40;
        // the floor goes: columns fall one after another, and the spheres go with them
        [1, 0, 2].forEach((i, n) => anim(c.cols[i], [{ transform: 'none' }, { transform: `translateY(${run}px)` }], { duration: 520, delay: 40 + n * 75, easing: 'cubic-bezier(.6,0,.6,1)' }));
        [[c.a, 60], [c.b, 110]].forEach(([b, delay]) => anim(b, [{ transform: go2(b._at.x, b._at.y) }, { transform: go2(b._at.x, b._at.y - b._at.d * 0.35), offset: 0.28, easing: 'ease-in' }, { transform: go2(b._at.x, H + b._at.d) }], { duration: 560, delay, easing: 'ease-out' }));
        fly(c.mark, r && r.width && r.bottom > 0 ? { x: r.left, y: r.top, size: r.width } : null, { duration: 620, delay: 60 });
        return 690;
      },
    },
    /* Master Maze: the tray tips up, a Mazarble runs the path into the cup, and we fall in after it */
    mm: {
      draw(c, W, H) {
        const size = Math.min(W * 0.142, H * 0.105, 104), r = Math.min(W * 0.15, H * 0.1, 92);
        const cy = H * 0.5 + size * 0.95 + r * 0.55, top = cy - r * 1.55 - size * 0.55, wide = W + 2 * FAR;
        c.hole = { x: W / 2, y: cy, r };
        c.tray = el(c, 'm', `left:0;top:0;width:${W}px;height:${H}px;transform-origin:50% 100%`);
        c.sheet = el(c.tray, '', `left:${-FAR}px;top:${-FAR}px;width:${wide}px;height:${H + 2 * FAR}px;background:${GROUND.mm}`);
        const x0 = -30, y0 = cy + r * 2.1;
        c.path = `M${x0} ${y0}C${W * 0.2} ${y0 + r * 1.5} ${W * 0.24} ${cy - r * 0.9} ${W * 0.33} ${cy - r * 0.2}S${W / 2 - r * 0.7} ${cy + r * 0.4} ${W / 2} ${cy}`;
        c.lines = el(c.tray, '', '', `<svg><path d="${c.path}" fill="none" stroke="#120b06" stroke-width="${r * 0.2}" stroke-linecap="round"/><circle cx="${W / 2}" cy="${cy}" r="${r * 1.24}" fill="#120b06"/><circle cx="${W / 2}" cy="${cy}" r="${r * 1.04}" fill="#0b0b0c" stroke="#f3ebda" stroke-width="${r * 0.055}"/></svg>`);
        const ink = [];
        ['#000', '#3a1605', '#5a2208', '#7a2e0b', '#9a3a0b', '#b9480f', '#b84d13', '#b84d13', '#e2651e', '#e2651e', '#e2651e', '#ff7a2b'].forEach((col, i) => { const k = 0.15 - i * 0.0125; ink.push([k, k, col]); });
        ink.push([0, 0, '#f3ebda']);
        const left = W / 2 - (NAMES.master.w * size) / 2000;
        c.master = name(c, 'master', size, left, top - size * 0.9, ink);
        c.maze = name(c, 'maze', size, left, top, ink);
        c.marble = ball(c, r * 1.5, W / 2, cy, BLACK);
        c.lead = c.marble;
      },
      close(c, W, H) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', c.path);
        const len = p.getTotalLength(), roll = Array.from({ length: 13 }, (_, i) => { const q = p.getPointAtLength((len * i) / 12); return { transform: go2(q.x, q.y, `scale(${i === 12 ? 1 : 1.12})`) }; });
        const up = (e, dy, delay) => anim(e, [{ transform: go2(e._at.x, e._at.y + dy) }, { transform: go2(e._at.x, e._at.y) }], { duration: 440, delay, easing: OUT });
        return [
          anim(c.tray, [{ transform: `translateY(${H + FAR + 60}px) rotate(5deg)` }, { transform: 'none' }], { duration: 430, easing: 'cubic-bezier(.5,0,.15,1)' }),
          up(c.master, H, 60), up(c.maze, H, 100),
          anim(c.marble, roll, { duration: 380, delay: 190, easing: 'cubic-bezier(.35,.1,.5,1)' }), squash(c.marble, 570),
        ];
      },
      open(c, W, H) {
        const o = c.hole, T = 660, far = Math.hypot(Math.max(o.x, W - o.x), Math.max(o.y, H - o.y)) + 30, F = FAR, t0 = performance.now();
        // the cup opens out until it's the whole screen
        const cut = (r) => { const d = `path(evenodd,"M${-F} ${-F}H${W + F}V${H + F}H${-F}ZM${o.x - r} ${o.y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z")`; c.tray.style.clipPath = d; };
        c.sheet.style.cssText = `left:0;top:0;width:${W}px;height:${H}px;background:${GROUND.mm}`;
        const ring = el(c, 'm', `width:${2 * o.r}px;height:${2 * o.r}px;border-radius:50%;background:#0b0b0c`);
        c.insertBefore(ring, c.master);
        ring.style.transform = go2(o.x - o.r, o.y - o.r);
        anim(ring, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, delay: 90, easing: 'linear' });
        (function step(now) {
          const t = Math.max(0, Math.min(1, (now - t0 - 60) / T)), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          cut(o.r * 0.98 + (far - o.r) * e);
          if (t < 1 && c.isConnected) requestAnimationFrame(step); else c.tray.style.visibility = 'hidden';
        })(t0);
        const m = c.marble._at;
        anim(c.marble, [{ transform: go2(m.x, m.y) }, { transform: go2(m.x, m.y, 'scale(1.08)'), offset: 0.2, easing: 'ease-in' }, { transform: go2(m.x, m.y, 'scale(.02)') }], { duration: 330, easing: 'ease-out' });
        const at = document.querySelectorAll('#titleScreen .mark span');
        fly(c.master, lineOf(at[0]), { duration: 640, delay: 60 }); fly(c.maze, lineOf(at[1]), { duration: 640, delay: 95 });
        return 750;
      },
    },
  };

  function cover(to, W, H) {
    const c = document.createElement('div');
    c.className = 'tv';
    c.setAttribute('aria-hidden', 'true');
    c.style.background = 'transparent';
    COVERS[to].draw(c, W, H);
    root.append(c);
    return c;
  }
  // the browser's own bars follow along
  const meta = () => document.querySelector('meta[name="theme-color"]');
  const tint = (color) => { const m = meta(); if (m) { if (!m._was) m._was = m.content; m.content = color || m._was; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frames = (n) => new Promise((r) => { (function k() { n-- > 0 ? requestAnimationFrame(k) : r(); })(); });

  /* ------------------------------------------------------------ leaving */
  const warmed = {};
  /** fetch a game's page and everything it names, so it opens from the cache */
  function warm(url) {
    const link = navigator.connection;
    if (warmed[url] || (link && link.saveData)) return;
    warmed[url] = fetch(url, { priority: 'low' }).then((r) => r.text()).then((html) => {
      const base = new URL(url, location.href), seen = new Set();
      for (const m of html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"#]+\.(?:js|css|woff2)[^"]*)"/g)) {
        const u = new URL(m[1], base);
        if (u.origin === location.origin && !seen.has(u.href)) { seen.add(u.href); fetch(u.href, { priority: 'low' }).catch(() => {}); }
      }
    }).catch(() => { warmed[url] = null; });
  }
  let going = null;
  function go(url) {
    const to = gameOf(new URL(url, location.href).pathname);
    if (going && !going._arriving) return;
    if (going) clear(true); // still opening the last one: go anyway
    if (!to || to === here) { location.href = url; return; }
    const W = innerWidth, H = innerHeight;
    warm(url);
    try { sessionStorage.setItem(KEY, JSON.stringify({ to, from: here, w: W, h: H, t: Date.now() })); } catch (e) { location.href = url; return; }
    const c = (going = cover(to, W, H));
    const still = calm.matches ? [anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'linear' })] : COVERS[to].close(c, W, H);
    setTimeout(() => { if (going === c) tint(GROUND[to]); }, 260);
    const rest = Math.max(...still.map((a) => { const t = a.effect.getComputedTiming(); return t.endTime; }));
    // leave from a still picture, once it has really been drawn
    Promise.race([Promise.all(still.map((a) => a.finished)), wait(rest + 250)]).then(() => Promise.race([frames(2), wait(200)])).then(() => { // a tab nobody is looking at draws no frames
      if (going !== c) return;
      location.href = url;
      setTimeout(() => { if (going === c) clear(); }, 9000); // never got there
    }, () => { location.href = url; });
  }
  function clear(quiet) {
    if (going) going.remove();
    going = null;
    root.classList.remove('tv-hold', 'tv-title', 'tv-same');
    root.style.background = '';
    tint('');
    if (!quiet) dispatchEvent(new Event('bl-travel-clear'));
  }

  /* ------------------------------------------------------------ arriving */
  function arrive() {
    let trip = null;
    try { trip = JSON.parse(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); } catch (e) {}
    if (!trip || trip.to !== here || Date.now() - trip.t > 15000 || !COVERS[here]) return;
    const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav && nav.type !== 'navigate') return;
    // same width: keep the leaving page's height too, so nothing shifts when the browser's bars differ
    const W = innerWidth, same = Math.abs(W - trip.w) < 2 && Math.abs(innerHeight - trip.h) < 180, H = same ? trip.h : innerHeight;
    const c = (going = cover(here, W, H));
    c._arriving = true;
    root.classList.add('tv-hold', 'tv-title', 'tv-same');
    root.style.background = GROUND[here];
    const born = performance.now();
    const parsed = new Promise((r) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r, { once: true }) : r()));
    // slow to load: let the cover breathe until it's ready
    let idle = null;
    setTimeout(() => { if (going === c && !c._open && !calm.matches) idle = anim(c.lead.firstElementChild, [{ transform: 'none' }, { transform: 'translateY(-7%) scale(.98,1.03)' }, { transform: 'none' }, { transform: 'scale(1.03,.97)' }, { transform: 'none' }], { duration: 1100, iterations: Infinity, easing: 'ease-in-out' }); }, 650);
    const ready = parsed.then(() => { tint(GROUND[here]); return Promise.race([document.fonts ? document.fonts.ready : 0, wait(900)]); }).then(() => new Promise((done) => {
      // ready means frames are arriving on time, several in a row
      let good = 0, last = 0;
      requestAnimationFrame(function k(now) {
        good = last && now - last < 30 ? good + 1 : 0;
        last = now;
        if (good >= 4 || performance.now() - born > 3200) done(); else requestAnimationFrame(k);
      });
    }));
    Promise.race([ready, wait(6000)]).then(async () => {
      if (going !== c) return;
      c._open = true;
      if (idle) { const now = getComputedStyle(c.lead.firstElementChild).transform; idle.cancel(); anim(c.lead.firstElementChild, [{ transform: now }, { transform: 'none' }], { duration: 120 }); }
      root.classList.remove('tv-hold'); // the page starts its own entrance as the cover starts to go
      root.style.background = '';
      c.style.pointerEvents = 'none';
      let ms = 170;
      try { if (calm.matches) anim(c, [{ opacity: 1 }, { opacity: 0 }], { duration: 170, easing: 'linear' }); else ms = COVERS[here].open(c, innerWidth, H); } catch (e) { ms = 0; }
      setTimeout(() => { if (going === c) tint(''); }, ms * 0.45);
      await wait(ms);
      if (going !== c) return;
      root.classList.remove('tv-title');
      if (COVERS[here].land && !calm.matches) COVERS[here].land();
      // the drawn title sits exactly on the real one: fade it so no pixel jumps
      if (!calm.matches) await anim(c, [{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: 'linear' }).finished.catch(() => {});
      c.remove();
      if (going === c) going = null; // unless another game was picked during that fade
    });
  }

  const tab = (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && a.origin === location.origin && !a.hash) { const to = gameOf(a.pathname); if (to && to !== here) warm(a.href); }
  };
  for (const type of ['pointerover', 'touchstart', 'focusin']) document.addEventListener(type, tab, { passive: true });
  addEventListener('pageshow', (e) => { if (e.persisted) clear(); });

  window.BLTravel = { go, warm };
  arrive();
})();
