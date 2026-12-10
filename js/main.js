/* STRATOS Clothing — shared scripts */
(function () {
  'use strict';

  /* ---------- Auth state (demo, localStorage) ---------- */
  var KEY = 'stratosUser';
  function getUser() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setUser(v) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} }
  window.Stratos = { getUser: getUser, setUser: setUser };
  if (getUser()) document.body.classList.add('is-auth');

  /* ---------- Logo image (stratoslogo.png, next to your HTML files) ---------- */
  var LOGO_SRC = (document.body.dataset.base || '') + 'stratoslogo.png';
  // The PNG has a lot of empty white space around the artwork, so it is cropped to the artwork here.
  // Fractions of the full image (left, top, width, height) where the artwork sits, and the image's height/width ratio.
  // If the crop looks off, tweak these four numbers.
  var CROP = { l: 0.255, t: 0.352, w: 0.470, h: 0.320, ratio: 1.25 };
  var BOX_H = 1.5;                                        // logo height in em (≈ height of "STRATOS CLOTHING")
  var BOX_W = BOX_H * (CROP.w / (CROP.h * CROP.ratio));   // keeps the artwork's proportions
  function logoImg() {
    var iw = BOX_W / CROP.w, ih = iw * CROP.ratio;
    return '<span class="logo-crop" style="position:relative;display:inline-block;overflow:hidden;vertical-align:middle;' +
      'width:' + BOX_W.toFixed(3) + 'em;height:' + BOX_H + 'em;margin:-.2em 0;">' +
      '<img src="' + LOGO_SRC + '" alt="Stratos S°" style="position:absolute;max-width:none;display:block;' +
      'width:' + iw.toFixed(3) + 'em;height:' + ih.toFixed(3) + 'em;' +
      'left:' + (-CROP.l * iw).toFixed(3) + 'em;top:' + (-CROP.t * ih).toFixed(3) + 'em;"></span>';
  }

  /* ---------- Theme (light / dark) ---------- */
  var TKEY = 'stratosTheme', root = document.documentElement;
  function storedTheme() { try { return localStorage.getItem(TKEY); } catch (e) { return null; } }
  function systemTheme() { return window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; }
  function currentTheme() { return root.getAttribute('data-theme') || storedTheme() || systemTheme(); }
  function applyTheme(t) {
    root.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
    m.content = t === 'light' ? '#faf6ec' : '#000000';
    var b = document.querySelector('.theme-toggle');
    if (b) b.setAttribute('aria-label', 'Switch to ' + (t === 'light' ? 'dark' : 'light') + ' mode');
  }
  function mountThemeToggle() {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-toggle';
    b.innerHTML =
      '<svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>' +
      '<svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
    b.onclick = function () {
      var next = currentTheme() === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(TKEY, next); } catch (e) {}
      applyTheme(next);
    };
    var right = document.querySelector('.nav-right');
    if (right) right.insertBefore(b, right.firstChild);
    else { b.classList.add('floating'); document.body.appendChild(b); }
    applyTheme(currentTheme());
  }
  // follow the device setting until the visitor picks a theme themselves
  if (window.matchMedia) {
    var mq = matchMedia('(prefers-color-scheme: light)');
    var onSys = function () { if (!storedTheme()) applyTheme(systemTheme()); };
    if (mq.addEventListener) mq.addEventListener('change', onSys); else if (mq.addListener) mq.addListener(onSys);
  }
  window.Stratos.getTheme = currentTheme;

  function toast(msg) {
    var t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }
  window.Stratos.toast = toast;

  /* ---------- Cart (kept in this browser until checkout) ---------- */
  var CKEY = 'stratosCart';
  function cartGet() { try { var c = JSON.parse(localStorage.getItem(CKEY) || '[]'); return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function cartSave(c) { try { localStorage.setItem(CKEY, JSON.stringify(c)); } catch (e) {} updateBadge(); }
  function cartCount() { return cartGet().reduce(function (n, i) { return n + (i.qty || 0); }, 0); }
  function updateBadge() {
    var n = cartCount();
    [].forEach.call(document.querySelectorAll('.cart-badge'), function (b) { b.textContent = n; b.style.display = n ? 'grid' : 'none'; });
  }
  window.Stratos.cart = {
    get: cartGet, save: cartSave, count: cartCount,
    add: function (item) {              // item: {key, variant_id, slug, name, color, size, price, max}
      var c = cartGet(), max = Math.min(10, item.max || 10), f = c.filter(function (i) { return i.key === item.key; })[0];
      if (f) { if (f.qty >= max) return false; f.qty++; f.max = max; f.price = item.price; }
      else { item.qty = 1; item.max = max; c.push(item); }
      cartSave(c); return true;
    },
    setQty: function (key, q) {
      var c = cartGet().filter(function (i) { if (i.key === key) { i.qty = Math.min(q, Math.min(10, i.max || 10)); } return i.qty > 0; });
      cartSave(c);
    },
    remove: function (key) { cartSave(cartGet().filter(function (i) { return i.key !== key; })); },
    clear: function () { cartSave([]); }
  };
  window.addEventListener('storage', updateBadge);

  function mountCartButton() {
    if (/(signin|code|cart)\.html$/.test(location.pathname)) return;
    var a = document.createElement('a');
    a.href = 'cart.html'; a.className = 'theme-toggle cart-btn'; a.setAttribute('aria-label', 'Cart');
    a.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h8.8a1 1 0 0 0 1-.8L20 7H6"/></svg><span class="cart-badge" style="display:none">0</span>';    var right = document.querySelector('.nav-right');
    if (right) right.insertBefore(a, right.firstChild);
    else { a.classList.add('floating', 'second'); document.body.appendChild(a); }
    updateBadge();
  }

  /* ---------- Product artwork (inline SVG) ---------- */
  // Logo image placed in the same box the old "S°" text occupied.
  // y = old text baseline, s = old font size, cx = horizontal centre, c = old text colour
  function logo(y, s, c, cx) {
    cx = cx == null ? 100 : cx;
    var h = s * 1.4, w = h * (CROP.w / (CROP.h * CROP.ratio));   // artwork only, same proportions
    var iw = w / CROP.w, ih = iw * CROP.ratio, x = cx - w / 2, top = y - h * 0.8;
    var dark = c && c.toLowerCase() !== '#fff' && c.toLowerCase() !== '#ffffff';
    return '<svg x="' + x + '" y="' + top + '" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" overflow="hidden"' +
      (dark ? ' style="filter:brightness(0)"' : '') + '>' +
      '<image href="' + LOGO_SRC + '" x="' + (-CROP.l * iw) + '" y="' + (-CROP.t * ih) + '" width="' + iw + '" height="' + ih + '"/></svg>';
  }
  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16), r = (n >> 16) + amt, g = ((n >> 8) & 255) + amt, b = (n & 255) + amt;
    r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }
  var Art = {
    hoodie: function (c, mark) {
      mark = mark || '#fff';
      return '<svg viewBox="0 0 200 210" role="img" aria-label="Hoodie">' +
        '<path d="M62 22 Q100 -2 138 22 L170 40 L196 150 L166 158 L158 98 L158 200 Q100 208 42 200 L42 98 L34 158 L4 150 L30 40 Z" fill="' + c + '"/>' +
        '<path d="M62 22 Q100 52 138 22 Q128 70 100 74 Q72 70 62 22Z" fill="' + shade(c, -26) + '"/>' +
        '<path d="M42 176 Q100 188 158 176 L158 200 Q100 208 42 200Z" fill="' + shade(c, -14) + '"/>' +
        '<path d="M70 108 H130 L124 140 H76 Z" fill="' + shade(c, -12) + '" opacity=".6"/>' +
        logo(92, 22, mark) + '</svg>';
    },
    tee: function (c, mark) {
      mark = mark || '#fff';
      return '<svg viewBox="0 0 200 190" role="img" aria-label="T-shirt">' +
        '<path d="M70 14 Q100 36 130 14 L184 38 L196 84 L160 92 L160 178 L40 178 L40 92 L4 84 L16 38 Z" fill="' + c + '"/>' +
        '<path d="M70 14 Q100 36 130 14 Q122 42 100 44 Q78 42 70 14Z" fill="' + shade(c, -24) + '"/>' +
        logo(88, 22, mark) + '</svg>';
    },
    shorts: function (c, mark) {
      mark = mark || '#fff';
      return '<svg viewBox="0 0 200 170" role="img" aria-label="Shorts">' +
        '<path d="M32 18 H168 L178 150 H112 L100 78 L88 150 H22 Z" fill="' + c + '"/>' +
        '<path d="M32 18 H168 L170 36 H30 Z" fill="' + shade(c, -20) + '"/>' +
        '<path d="M100 36 V78" stroke="' + shade(c, -30) + '" stroke-width="2"/>' +
        logo(62, 14, mark, 60) + '</svg>';
    }
  };
  window.Stratos.Art = Art;

  /* ---------- Catalog data ---------- */
  var CATALOG = {
    hoodie: { name: 'Hoodie', plural: 'Hoodies', price: 1899, title: 'STRATOS PREMIUM HOODIE', chartTitle: 'PREMIUM ROODIES V3.0',
      colors: [['Midnight Black', '#111111'], ['Cloud White', '#f4f4f4', '#222'], ['Heather Gray', '#9b9b9b', '#fff'],
               ['Crimson Red', '#a3162a'], ['Forest Green', '#13472a'], ['Navy Blue', '#14224d']],
      chart: [['S', '25.00', '26.00', '22.00'], ['M', '26.00', '27.00', '22.50'], ['L', '27.00', '28.00', '23.00'],
              ['XL', '28.00', '29.00', '23.50'], ['2XL', '29.50', '30.00', '24.00'], ['3XL', '31.00', '31.00', '24.50']],
      about: 'Engineered for high-end comfort and a sleek, versatile aesthetic. Featuring a heavyweight premium fleece in a relaxed fit, this piece provides an effortless, elevated fit that maintains its shape wash after wash.',
      specs: ['Premium Fleece Knit: heavyweight, ultra-soft fabric engineered for exceptional breathability and long-lasting wear.',
              'Relaxed Fit: drop-shoulder cut with a roomy body for an easy layered look.',
              'Double-Lined Hood: holds its shape with an adjustable drawcord.',
              'Signature Branding: embroidered Stratos S° mark on the chest.'],
      measure: ['Width (left to right): measured flat across the chest from armpit to armpit.',
                'Length: measured from the highest point of the shoulder down to the bottom hem.',
                'Sleeve: measured from the shoulder seam straight down to the cuff.'] },
    tshirt: { name: 'T-Shirt', plural: 'T-Shirts', price: 799, title: 'STRATOS PREMIUM PLAIN', chartTitle: 'STRATOS PREMIUM PLAIN',
      colors: [['Midnight Black', '#111111'], ['Cloud White', '#f4f4f4', '#222'], ['Heather Gray', '#9b9b9b', '#fff'],
               ['Crimson Red', '#a3162a'], ['Forest Green', '#13472a'], ['Navy Blue', '#14224d']],
      chart: [['S', '20.00', '27.00', '8.50'], ['M', '21.00', '28.00', '9.00'], ['L', '22.00', '29.00', '9.50'],
              ['XL', '23.00', '30.00', '10.00'], ['2XL', '24.50', '31.00', '10.50'], ['3XL', '26.00', '32.00', '11.00']],
      about: 'Engineered for high-end comfort and a sleek, versatile look. A heavyweight cotton tee with a structured shoulder and a clean boxy silhouette that holds its shape.',
      specs: ['Premium Cotton: dense, soft hand-feel with a smooth surface for sharp prints.',
              'Reinforced collar: ribbed neckline that resists stretching.',
              'Boxy Cut: modern, slightly oversized fit through the body.'],
      measure: ['Width: measured flat across the chest from armpit to armpit.',
                'Length: measured from the highest point of the shoulder to the bottom hem.',
                'Sleeve: measured from the shoulder seam to the sleeve opening.'] },
    shorts: { name: 'Shorts', plural: 'Shorts', price: 899, title: 'STRATOS PREMIUM SHORTS', chartTitle: 'STRATOS SHORTS',
      colors: [['Midnight Black', '#111111'], ['Cloud White', '#f4f4f4', '#222'], ['Heather Gray', '#9b9b9b', '#fff'],
               ['Crimson Red', '#a3162a'], ['Forest Green', '#13472a'], ['Navy Blue', '#14224d']],
      chart: [['S', '26.00', '18.00', '8.50'], ['M', '28.00', '18.50', '9.00'], ['L', '30.00', '19.00', '9.50'],
              ['XL', '32.00', '19.50', '10.00'], ['2XL', '34.00', '20.00', '10.50']],
      about: 'Relaxed-fit fleece shorts built to match the Stratos hoodie line: soft, structured and made for everyday wear.',
      specs: ['Fleece Blend: soft brushed interior.', 'Elastic waistband with internal drawcord.', 'Side pockets and embroidered S° mark.'],
      measure: ['Waist: measured flat across the top of the waistband (unstretched).', 'Inseam: measured from the crotch seam to the hem.', 'Hem: measured flat across one leg opening.'] }
  };
  window.Stratos.CATALOG = CATALOG;

  /* ---------- Shared header / footer ---------- */
  var BASE = (document.body.dataset.base || '');
  function bigLogo(withNav) {
    return '<div class="center-logo"><a href="' + BASE + 'index.html" class="big-mark" aria-label="Stratos home">' +
      logoImg() + '</a>' + (withNav || '') + '</div>';
  }
  window.Stratos.bigLogo = bigLogo;

  function mountHomeNavbar() {
    var el = document.getElementById('navbar'); if (!el) return;
    var onHome = /index\.html$|\/$/.test(location.pathname) || location.pathname === '';
    var pre = onHome ? '' : 'index.html';
    el.innerHTML =
      '<div class="container">' +
      '<a class="brand" href="' + (onHome ? '#home' : 'index.html') + '"><span class="mark">' + logoImg() + '</span><span class="name">STRATOS<small>CLOTHING</small></span></a>' +
      '<nav class="nav-links" id="navLinks">' +
      '<a href="' + (onHome ? '#home' : 'index.html') + '" data-s="home">Home</a><a href="' + pre + '#products" data-s="products">Products</a>' +
      '<a href="' + pre + '#about" data-s="about">About Us</a><a href="' + pre + '#contact" data-s="contact">Contact</a></nav>' +
      '<div class="nav-right">' +
      '<a class="btn btn-gold btn-sm logged-out-only" href="signin.html">Sign In</a>' +
      '<div class="logged-in-only"><button class="avatar-btn" id="avatarBtn" aria-label="Account">' +
      '<svg viewBox="0 0 24 24" fill="#000"><circle cx="12" cy="8" r="4.5"/><path d="M3 21c0-4.5 4-7 9-7s9 2.5 9 7z"/></svg></button>' +
      '<div class="user-menu" id="userMenu"><p id="userEmail"></p><a href="index.html#products">My Shop</a><a href="orders.html">My Orders</a><button id="signOut">Sign out</button></div></div>' +
      '<button class="hamburger" id="burger" aria-label="Menu">☰</button></div></div>';

    var u = getUser(); if (u) document.getElementById('userEmail').textContent = u;
    document.getElementById('burger').onclick = function () { document.getElementById('navLinks').classList.toggle('open'); };
    document.getElementById('navLinks').addEventListener('click', function () { this.classList.remove('open'); });
    document.getElementById('avatarBtn').onclick = function (e) { e.stopPropagation(); document.getElementById('userMenu').classList.toggle('open'); };
    document.addEventListener('click', function () { var m = document.getElementById('userMenu'); if (m) m.classList.remove('open'); });
    var doSignOut = function () { if (window.Stratos.db) window.Stratos.db.signOut(); setUser(null); document.body.classList.remove('is-auth'); toast('Signed out'); };
    document.getElementById('signOut').onclick = doSignOut;

    // scrollspy
    var map = { products: 'products', about: 'about', contact: 'contact' };
    if (onHome && 'IntersectionObserver' in window) {
      var links = el.querySelectorAll('[data-s]');
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (e.isIntersecting) links.forEach(function (a) { a.classList.toggle('active', a.dataset.s === e.target.id); });
        });
      }, { rootMargin: '-45% 0px -50% 0px' });
      Object.keys(map).forEach(function (id) { var s = document.getElementById(id); if (s) io.observe(s); });
    }
  }

  function mountFooter() {
    var el = document.getElementById('footer'); if (!el) return;
    el.innerHTML =
      '<footer class="footer"><div class="container"><div class="grid">' +
      '<div><a class="brand" href="index.html"><span class="mark">' + logoImg() + '</span><span class="name">STRATOS<small>CLOTHING</small></span></a>' +
      '<p>Quality streetwear made with purpose: premium fabrics, clean cuts and designs built to last.</p></div>' +
      '<ul><li><i class="i-ig">◎</i>@StratosClothing</li><li><i class="i-fb">f</i>@StratosClothing</li>' +
      '<li><i class="i-tt">♪</i>@StratosClothing</li><li><i class="i-yt">▶</i>@StratosClothing</li></ul>' +
      '<div class="info"><h4>Contact</h4><p>hello@stratosclothing.com</p><p>+63 912 345 6789</p><p>Davao City, Philippines</p></div></div>' +
      '<div class="legal"><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms of Service</a></div>' +
      '<div class="copy">© ' + new Date().getFullYear() + ' Stratos Clothing. All rights reserved.</div></div></footer>';
  }

  mountHomeNavbar();
  mountFooter();
  mountThemeToggle();
  mountCartButton();
})();