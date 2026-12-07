// Merchant name tidying and rule lookup.

// Payment processors whose real merchant comes AFTER the "*".
const PROCESSORS = ['SUMUP', 'SQ', 'SQUARE', 'ZETTLE', 'IZ', 'IZETTLE', 'PAYPAL', 'PP', 'SP', 'STRIPE', 'WPY', 'CRV', 'TST', 'DNH', 'GOOGLE', 'APPLE', 'MNK', 'CKO', 'PAY', 'SMP', 'NYX', 'NAYAX', 'KLARNA', 'CLEARPAY', 'LV'];
// Prefixes that ARE the merchant.
const PROCESSOR_BRAND = { UBR: 'Uber', UBER: 'Uber' };

// Known brands → pretty names (matched against the start of the cleaned name).
const BRANDS = [
  [/^AMAZON SERVICOS|^AMAZON\.COM\.BR/, 'Amazon Brazil'],
  [/^(AMZN|AMAZON|AMZ)\b.*?(PRIME)?/, m => /PRIME/.test(m) ? 'Amazon Prime' : 'Amazon'],
  [/^AMAZON PRIME|^PRIME VIDEO/, 'Amazon Prime'],
  [/^TESCO PFS\b|^TESCO PETROL/, 'Tesco Petrol'], [/^TESCO\b/, 'Tesco'], [/^SAINSBURY/, "Sainsbury's"], [/^ASDA\b/, 'Asda'], [/^MORRISON/, 'Morrisons'],
  [/^ALDI\b/, 'Aldi'], [/^LIDL\b/, 'Lidl'], [/^WAITROSE/, 'Waitrose'], [/^(M ?& ?S|MARKS ?(&|AND) ?SPENCER)/, 'M&S'],
  [/^CO-?OP\b|^COOP\b|^CO OP\b/, 'Co-op'], [/^ICELAND\b/, 'Iceland'], [/^OCADO/, 'Ocado'],
  [/^BOOTS\b/, 'Boots'], [/^SUPERDRUG/, 'Superdrug'], [/^GREGGS/, 'Greggs'], [/^PRET\b/, 'Pret'],
  [/^COSTA\b/, 'Costa'], [/^STARBUCKS/, 'Starbucks'], [/^CAFFE NERO|^NERO\b/, 'Caffè Nero'], [/^MCDONALD/, "McDonald's"],
  [/^KFC\b/, 'KFC'], [/^NANDOS|^NANDO'S/, "Nando's"], [/^SUBWAY/, 'Subway'], [/^DELIVEROO/, 'Deliveroo'],
  [/^UBER ?EATS|^UBER \*?EATS/, 'Uber Eats'], [/^UBER\b/, 'Uber'], [/^JUST ?EAT/, 'Just Eat'], [/^TRAINLINE/, 'Trainline'],
  [/^TFL\b|^TRANSPORT FOR LONDON/, 'TfL'], [/^NETFLIX/, 'Netflix'], [/^SPOTIFY/, 'Spotify'], [/^DISNEY/, 'Disney+'],
  [/^APPLE\.COM|^APPLE COM|^ITUNES/, 'Apple'], [/^GOOGLE\b/, 'Google'], [/^MICROSOFT|^MSFT/, 'Microsoft'],
  [/^PAYPAL\b/, 'PayPal'], [/^EBAY/, 'eBay'], [/^ARGOS/, 'Argos'], [/^IKEA/, 'IKEA'], [/^PRIMARK/, 'Primark'],
  [/^NEXT\b/, 'Next'], [/^JOHN LEWIS/, 'John Lewis'], [/^WH ?SMITH/, 'WHSmith'], [/^SHELL\b/, 'Shell'], [/^BP\b/, 'BP'],
  [/^ESSO\b/, 'Esso'], [/^TEXACO/, 'Texaco'], [/^SCREWFIX/, 'Screwfix'], [/^B ?& ?Q\b/, 'B&Q'], [/^WICKES/, 'Wickes'],
  [/^HOLLAND ?(&|AND) ?BARRETT/, 'Holland & Barrett'], [/^POUNDLAND/, 'Poundland'], [/^HOME ?BARGAINS/, 'Home Bargains'],
  [/^B ?& ?M\b/, 'B&M'], [/^CURRYS/, 'Currys'], [/^VODAFONE/, 'Vodafone'], [/^EE\b/, 'EE'], [/^O2\b/, 'O2'],
  [/^THREE\b|^3 MOBILE/, 'Three'], [/^GIFFGAFF/, 'giffgaff'], [/^SKY\b/, 'Sky'], [/^BT\b|^BT GROUP/, 'BT'],
  [/^VIRGIN ?MEDIA/, 'Virgin Media'], [/^OCTOPUS/, 'Octopus Energy'], [/^BRITISH GAS/, 'British Gas'], [/^EDF\b/, 'EDF'],
  [/^E\.?ON\b/, 'E.ON'], [/^DVLA/, 'DVLA'], [/^TV LICEN/, 'TV Licence'], [/^PURE ?GYM/, 'PureGym'], [/^THE GYM/, 'The Gym'],
  [/^AVIVA/, 'Aviva'], [/^ADMIRAL/, 'Admiral'], [/^DIRECT LINE/, 'Direct Line'], [/^LEGAL ?(&|AND) ?GENERAL|^L&G\b/, 'Legal & General'],
  [/^RYANAIR/, 'Ryanair'], [/^EASYJET/, 'easyJet'], [/^JET2/, 'Jet2'], [/^BRITISH AIRWAYS|^BA\b/, 'British Airways'],
  [/^BOOKING\.COM|^BOOKING COM/, 'Booking.com'], [/^AIRBNB/, 'Airbnb'], [/^AVOLTA|^WORLD DUTY FREE|^WDF\b/, 'World Duty Free'],
  [/^CAVU\b/, 'CAVU'], [/^RINGGO|^RING GO/, 'RingGo'], [/^PAYBYPHONE/, 'PayByPhone'], [/^NCP\b/, 'NCP'],
  [/^ANTHROPIC/, 'Claude (Anthropic)'], [/^ZEST\b/, 'Zest'], [/^BARCLAYCARD/, 'Barclaycard'], [/^H3G\b/, 'Three'], [/^DOMINO/, "Domino's"],
  [/^NORTH ?WEST ?VEN/, 'North West Vending'], [/^JUST ?PARK/, 'JustPark'], [/^Q ?PARK/, 'Q-Park'],
];

// Trailing location noise.
const COUNTRY = new Set(['GBR', 'GB', 'UK', 'LND', 'ENG', 'ESP', 'FRA', 'DEU', 'IRL', 'USA', 'US', 'NLD', 'ITA', 'PRT', 'BEL', 'CHE', 'AUT', 'POL', 'GRC', 'TUR', 'CAN', 'AUS', 'LUX', 'SWE', 'DNK', 'NOR', 'FIN', 'CZE', 'HRV', 'MLT', 'CYP', 'ARE', 'IND', 'CHN', 'JPN', 'MEX', 'ISL', 'HUN', 'ROU', 'BGR', 'SVK', 'SVN', 'EST', 'LVA', 'LTU', 'IE', 'FR', 'ES', 'DE', 'NL', 'IT', 'BRA', 'DUB', 'NH', 'TX', 'CA', 'NY']);
const PLACES = new Set(('LONDON MANCHESTER LIVERPOOL LEEDS BIRMINGHAM GLASGOW EDINBURGH BRISTOL SHEFFIELD NEWCASTLE NOTTINGHAM LEICESTER ' +
  'COVENTRY BRADFORD CARDIFF BELFAST STOKE WOLVERHAMPTON PLYMOUTH SOUTHAMPTON PORTSMOUTH DERBY SWANSEA YORK HULL READING ' +
  'OXFORD CAMBRIDGE BRIGHTON BOLTON WIGAN WARRINGTON STOCKPORT OLDHAM ROCHDALE SALFORD PRESTON BLACKPOOL CHESTER CREWE ' +
  'BIRKENHEAD WIRRAL SOUTHPORT ST HELENS WIDNES RUNCORN HARROGATE HUDDERSFIELD HALIFAX WAKEFIELD DONCASTER ROTHERHAM ' +
  'BARNSLEY SUNDERLAND DURHAM MIDDLESBROUGH LANCASTER BURY BLACKBURN BURNLEY ABERDEEN DUNDEE INVERNESS NORWICH IPSWICH ' +
  'EXETER BATH GLOUCESTER CHELTENHAM SWINDON LUTON WATFORD MILTON KEYNES NORTHAMPTON PETERBOROUGH LINCOLN CARLISLE ' +
  'TRAFFORD ALTRINCHAM SALE KNUTSFORD MACCLESFIELD ORMSKIRK KIRKBY BOOTLE CROSBY HUYTON PRESCOT ' +
  'MADRID BARCELONA MALAGA PARIS DUBLIN AMSTERDAM ROME MILAN LISBON PORTO BERLIN MUNICH ' +
  'MUENCHEN PLANO BINGHAM SAN FRANCISCO ST ALBANS SAINT HELENS HEMEL HEMPSTEAD HEMPSTEA LUTON COOKSTOWN ' +
  'MAN INTERNET ONLINE WWW GB').split(/\s+/));
const NOISE = new Set(['STORES', 'STORE', 'LTD', 'LIMITED', 'PLC', 'LLP', 'INC', 'CO', 'SUPERSTORE', 'SSTORE', 'EXTRA', 'METRO', 'EXPRESS', 'PFS', 'SSL', 'CD', 'DD', 'SO', 'BP', 'VIS', 'VISA', 'CONTACTLESS', 'CLS', 'GROUP', ')))']);

export function cleanRaw(raw) {
  return String(raw || '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
}

// "TESCO STORES 3297" → "Tesco"; "SumUp **FERN CAFE Leeds GBR" → "Fern Cafe"
export function tidyMerchant(raw) {
  let o = cleanRaw(raw);
  if (!o) return '';
  let s = o.toUpperCase();
  if (/\bATM\b|^CASH\b/.test(s)) return 'Cash withdrawal';
  // processor prefixes: "SUMUP **NAME", "SQ *NAME", "PAYPAL *NAME", "NYX*NAME"
  const m = o.match(/^([A-Za-z0-9.]{1,8})\s?\*+\s*(.+)$/);
  if (m) {
    const pre = m[1].replace(/\.$/, '').toUpperCase();
    if (PROCESSOR_BRAND[pre]) return PROCESSOR_BRAND[pre];
    if (PROCESSORS.includes(pre)) { if (pre !== 'PAYPAL' || /\w{3,}/.test(m[2])) o = m[2]; }
    else o = m[1] + ' ' + m[2]; // "AMAZON* 8W2337PQ5" → "AMAZON 8W2337PQ5"
  }
  o = o.replace(/\*+/g, ' ').trim();
  s = o.toUpperCase();
  for (const [re, name] of BRANDS) {
    const mm = s.match(re);
    if (mm) return typeof name === 'function' ? name(s) : name;
  }
  // split joined words ("MotorFuelLimited" → "Motor Fuel Limited"), drop bank suffixes
  s = o.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase().replace(/\bFIRST PAYMENT\b/g, ' ').replace(/\s+(CR|DR)$/, '')
    .replace(/\bWWW\./g, '').replace(/\.(COM|CO\.UK|NET|ORG)\b/g, '');
  let words = s.split(/\s+/).filter(Boolean);
  // drop tokens with digits (store numbers, references) unless the whole thing would vanish
  const letters = w => (w.match(/[A-Z]/g) || []).length, digits = w => (w.match(/\d/g) || []).length;
  const noDigits = words.filter((w, i) => !/\d/.test(w) || /^[A-Z]\d$|^\d[A-Z]$/.test(w) || (i === 0 && letters(w) > digits(w)));
  if (noDigits.length) words = noDigits;
  // drop noise words (keep at least one word)
  const nn = words.filter(w => !NOISE.has(w));
  if (nn.length) words = nn;
  // strip trailing country/place tokens and cut-off single letters ("FAKE ASSURANCE L")
  while (words.length > 1 && (COUNTRY.has(words[words.length - 1]) || PLACES.has(words[words.length - 1]) || /^[A-Z]$/.test(words[words.length - 1]))) words.pop();
  words = words.map(w => w.replace(/^[^A-Z0-9&']+|[^A-Z0-9&'+]+$/g, '')).filter(Boolean);
  if (!words.length) return titleCase(cleanRaw(raw));
  return titleCase(words.slice(0, 4).join(' '));
}

export function titleCase(s) {
  return s.toLowerCase().replace(/(^|[\s\-/&(])([a-z])/g, (a, b, c) => b + c.toUpperCase())
    .replace(/\b(Uk|Gb|Tv|Atm|Nhs|Dvla|Hmrc|Bt|Ee|Ikea|Kfc|Tfl|Ncp|Hsbc|Dd|So|Bp|Ev|Pfs|Bma|Gmc|Bjj)\b/g, w => w.toUpperCase());
}

export function merchantKey(name) {
  return String(name || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
}

// rules: { [key]: { key, name, categoryId, mergedInto } }
export function resolveRule(rules, key) {
  let r = rules[key], guard = 0;
  while (r && r.mergedInto && rules[r.mergedInto] && guard++ < 10) r = rules[r.mergedInto];
  return r || null;
}

// Card interest / fees recognition.
export function isInterestOrFee(raw) {
  return /\bINTEREST\b|\bINT CHARGE|\bLATE (PAYMENT )?FEE|\bOVER ?LIMIT|\bCASH ADVANCE FEE|\bCASH FEE|NON-?STERLING (TRANSACTION )?FEE|\bFX FEE|\bANNUAL FEE|\bMEMBERSHIP FEE|\bRETURNED PAYMENT FEE/i.test(raw || '');
}
// Looks like a card repayment / transfer between own accounts.
export function looksLikeCardPayment(raw, source) {
  const s = String(raw || '').toUpperCase();
  if (source === 'card') return /PAYMENT (RECEIVED|THANK)|THANK ?YOU|DIRECT DEBIT PAYMENT|DD PAYMENT|PAYMENT - THANK|^PAYMENT$|AUTOPAY/.test(s);
  return /HSBC (CREDIT )?CARD|CREDIT CARD|CARD PAYMENT|HSBC VISA|HSBC MASTERCARD|\bCC PAYMENT|HSBC CC|^HSBC ?(PLC|BANK)? ?\d{4,}/.test(s);
}
export function looksLikeSalary(raw) { return /SALARY|\bWAGES?\b|\bPAYROLL\b|\bBGC\b|\bNET PAY\b/i.test(raw || ''); }
