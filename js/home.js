(function () {
  var S = window.Stratos, A = S.Art;
  
  // Product category tiles
  var tiles = document.getElementById('tiles');
  [['tshirt', 'T-Shirts', 'tee'], ['hoodie', 'Hoodies', 'hoodie'], ['shorts', 'Shorts', 'shorts']].forEach(function (t) {
    var a = document.createElement('a');
    a.className = 'tile'; a.href = 'shop.html?c=' + t[0];
    a.innerHTML = '<span class="label">' + t[1] + '</span><div class="img">' + A[t[2]]('#111', '#fff') + '</div>';
    tiles.appendChild(a);
  });

  // Claim offer: go straight to shop when logged in
  document.getElementById('claimBtn').addEventListener('click', function (e) {
    if (S.getUser()) { e.preventDefault(); S.toast('You\'re in! 20% off is applied to your first order at checkout.'); }
  });

  // Contact form validation
  var form = document.getElementById('contactForm'), msg = document.getElementById('formMsg');
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var val = function (id) { return document.getElementById(id).value.trim(); };
    var ok = ['fn', 'ln', 'em', 'msg'].every(function (id) { return val(id); });
    var email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val('em'));
    msg.classList.toggle('error', !(ok && email));
    if (!ok) { msg.textContent = 'Please fill in every field.'; return; }
    if (!email) { msg.textContent = 'Please enter a valid email address.'; return; }
    var btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    var r = S.db ? await S.db.sendMessage({ first_name: val('fn'), last_name: val('ln'), email: val('em'), message: val('msg') }) : {};
    btn.disabled = false;
    if (r.error) { msg.classList.add('error'); msg.textContent = r.error; return; }
    msg.classList.remove('error'); msg.textContent = 'Thank you! Your message has been sent.'; form.reset();
  });
})();
