/* Code detection logic: works out what a scanned or typed code is,
   which barcode type to draw so the shop's scanner reads it, and a
   sensible card name and category. Pure functions, no DOM. */
(function (root) {
  // Scanner format name (html5-qrcode / ZXing) -> how we redraw it (bwip-js id)
  var FORMATS = {
    QR_CODE:     { bcid: 'qrcode',              label: 'QR code',     twoD: true },
    AZTEC:       { bcid: 'azteccode',           label: 'Aztec',       twoD: true },
    DATA_MATRIX: { bcid: 'datamatrix',          label: 'Data Matrix', twoD: true },
    PDF_417:     { bcid: 'pdf417',              label: 'PDF417',      twoD: true },
    EAN_13:      { bcid: 'ean13',               label: 'EAN-13' },
    EAN_8:       { bcid: 'ean8',                label: 'EAN-8' },
    UPC_A:       { bcid: 'upca',                label: 'UPC-A' },
    UPC_E:       { bcid: 'upce',                label: 'UPC-E' },
    CODE_128:    { bcid: 'code128',             label: 'Code 128' },
    CODE_39:     { bcid: 'code39',              label: 'Code 39' },
    CODE_93:     { bcid: 'code93',              label: 'Code 93' },
    CODABAR:     { bcid: 'rationalizedCodabar', label: 'Codabar' },
    ITF:         { bcid: 'interleaved2of5',     label: 'ITF' }
  };

  var CATEGORIES = {
    loyalty:  'Loyalty card',
    coupon:   'Coupon',
    gift:     'Gift card',
    menu:     'Menu or order link',
    link:     'Link',
    wifi:     'Wi-Fi',
    ticket:   'Ticket',
    contact:  'Contact',
    other:    'Code'
  };

  function digits(s) { return /^\d+$/.test(s); }

  // GS1 check digit for EAN-8 / UPC-A / EAN-13 (body without check digit)
  function gs1Check(body) {
    var sum = 0;
    for (var i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += +body[i] * w;
    return (10 - (sum % 10)) % 10;
  }
  function validGs1(s) {
    return digits(s) && gs1Check(s.slice(0, -1)) === +s.slice(-1);
  }

  // Best barcode type for a number someone typed off a physical card
  function guessFormat(text) {
    var t = text.trim();
    if (digits(t)) {
      if (t.length === 13 && validGs1(t)) return 'EAN_13';
      if (t.length === 12 && validGs1(t)) return 'UPC_A';
      if (t.length === 8 && validGs1(t)) return 'EAN_8';
      return 'CODE_128';
    }
    // Short card numbers like "AB-12345 678" go in a normal barcode, anything structured in a QR code
    if (/^[A-Za-z0-9\- ]{1,30}$/.test(t)) return 'CODE_128';
    return 'QR_CODE';
  }

  // Check the text can actually be drawn in that barcode type
  function validate(text, format) {
    var t = text.trim();
    if (!t) return 'The code is empty.';
    switch (format) {
      case 'EAN_13': return t.length === 13 && validGs1(t) ? null : 'EAN-13 needs 13 digits with a valid last digit.';
      case 'EAN_8':  return t.length === 8 && validGs1(t) ? null : 'EAN-8 needs 8 digits with a valid last digit.';
      case 'UPC_A':  return t.length === 12 && validGs1(t) ? null : 'UPC-A needs 12 digits with a valid last digit.';
      case 'UPC_E':  return digits(t) && (t.length === 8 || t.length === 6 || t.length === 7) ? null : 'UPC-E needs 6 to 8 digits.';
      case 'ITF':    return digits(t) && t.length % 2 === 0 ? null : 'ITF needs an even number of digits.';
      case 'CODE_39': return /^[0-9A-Z \-.$\/+%]+$/.test(t) ? null : 'Code 39 only takes capital letters, digits and - . $ / + %.';
      case 'CODABAR': return /^[A-D]?[0-9\-$:\/.+]+[A-D]?$/i.test(t) ? null : 'Codabar only takes digits and - $ : / . +';
      case 'CODE_128': case 'CODE_93': return /^[\x00-\x7f]+$/.test(t) ? null : 'This barcode type only takes plain letters and digits.';
      default: return FORMATS[format] ? null : 'Unknown barcode type.';
    }
  }

  function titleCase(s) {
    return s.replace(/[-_]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }

  function nameFromUrl(u) {
    try {
      var host = new URL(u).hostname.replace(/^(www|m|order|menu|app|go)\./, '');
      var parts = host.split('.');
      // e.g. starbucks.co.uk -> starbucks, joes-pizza.toasttab.com -> joes pizza
      var known = /^(toasttab|square|squareup|clover|opentable|resy|ubereats|doordash|wolt|bolt|linktr|qr-code-generator|menu|flipdish|sumup)$/;
      if (parts.length > 2 && known.test(parts[parts.length - 2])) return titleCase(parts[0]);
      var main = parts.length > 2 && parts[parts.length - 2].length <= 3 ? parts[parts.length - 3] : parts[parts.length - 2];
      return titleCase(main || host);
    } catch (e) { return ''; }
  }

  function parseWifi(t) {
    var get = function (k) { var m = t.match(new RegExp('[;:]' + k + ':((?:\\\\.|[^;])*)')); return m ? m[1].replace(/\\(.)/g, '$1') : ''; };
    return { ssid: get('S'), password: get('P'), security: get('T') };
  }

  // Main entry: what is this code?
  function analyse(text, format) {
    var t = (text || '').trim();
    if (!format || !FORMATS[format]) format = guessFormat(t);
    var info = FORMATS[format];
    var r = { text: t, format: format, formatLabel: info.label, bcid: info.bcid, twoD: !!info.twoD,
              category: 'other', name: '', url: '', details: {} };

    if (/^https?:\/\//i.test(t)) {
      r.url = t;
      r.name = nameFromUrl(t);
      r.category = /menu|order|table|toast|resy|opentable|flipdish|ubereats|doordash|wolt/i.test(t) ? 'menu'
                 : /coupon|promo|voucher|offer|discount/i.test(t) ? 'coupon'
                 : /loyal|reward|member|club|points|card/i.test(t) ? 'loyalty'
                 : /ticket|event|booking/i.test(t) ? 'ticket' : 'link';
    } else if (/^WIFI:/i.test(t)) {
      r.category = 'wifi'; r.details = parseWifi(t); r.name = r.details.ssid || 'Wi-Fi';
    } else if (/^(BEGIN:VCARD|MECARD:)/i.test(t)) {
      r.category = 'contact';
      var n = t.match(/(?:^|\n)FN:(.*)/i) || t.match(/MECARD:N:([^;]*)/i);
      r.name = n ? n[1].trim() : 'Contact';
    } else if (/coupon|promo|voucher|% ?off|discount/i.test(t)) {
      r.category = 'coupon';
    } else if (/gift/i.test(t)) {
      r.category = 'gift';
    } else if (!info.twoD || /^[A-Z0-9\- ]{6,24}$/i.test(t)) {
      // Plain numbers on a physical card or a 1D barcode are almost always loyalty / membership cards
      r.category = 'loyalty';
    }
    r.categoryLabel = CATEGORIES[r.category];
    r.problem = validate(t, format);
    if (digits(t) && (t.length === 13 || t.length === 12) && !validGs1(t) && format === 'CODE_128')
      r.hint = 'This looks like a shop barcode number, but the last digit does not match. Double check you typed it right.';
    return r;
  }

  var api = { FORMATS: FORMATS, CATEGORIES: CATEGORIES, analyse: analyse, guessFormat: guessFormat,
              validate: validate, gs1Check: gs1Check, nameFromUrl: nameFromUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Detect = api;
})(this);
