// Перевірка XML документів за схемами ДПС (check01.xsd, zrep01.xsd з 704002.zip, tax.gov.ua):
// послідовності елементів (xs:sequence: порядок, обов’язкові «!», необов’язкові «?», ROW «*»)
// і прості типи. Списки нижче — дослівно з XSD (лише ті типи, що використовує EBox).

const SEQUENCES = {
  CHECK: 'CHECKHEAD:CHead! CHECKTOTAL:CTotal? CHECKPAY:CPay? CHECKTAX:CTax? CHECKPTKS:CPtks? CHECKDUTYFREE:CDutyFree? CHECKDUTYFREEREMAINS:CDutyFreeRemains? CHECKBODY:CBody?',
  CHead:
    'DOCTYPE:xs:nonNegativeInteger! DOCSUBTYPE:xs:nonNegativeInteger? UID:xs:string! TIN:DGDrfo! IPN:DGHIPN0? ORGNM:DGStr256! IPNBUYER:DGHIPN0? POINTNM:DGStr256! POINTADDR:DGStr256? ORDERDATE:DGDate! ORDERTIME:DGTime! ORDERNUM:xs:positiveInteger! CASHDESKNUM:xs:positiveInteger! CASHREGISTERNUM:xs:positiveInteger! ORDERRETCASHREGNUM:xs:positiveInteger? ORDERRETDATE:DGDate? ORDERRETNUM:DGStr128? ORDERSTORNUM:DGStr128? OPERTYPENM:DGStr128? VEHICLERN:DGStr64? REVOKELASTONLINEDOC:xs:boolean? CASHIER:DGStr128? LOGOURL:DGStr256? COMMENT:xs:string? VER:xs:integer! ORDERTAXNUM:DGStr128? OFFLINE:xs:boolean? PREVDOCHASH:DGStr64? REVOKED:xs:boolean? STORNED:xs:boolean? TESTING:xs:boolean?',
  CTotal:
    'SUM:DGDecimal2? PWNSUMISSUED:DGDecimal2? PWNSUMRECEIVED:DGDecimal2? RNDSUM:DGDecimal2? NORNDSUM:DGDecimal2? NOTAXSUM:DGDecimal2? COMMISSION:DGDecimal2? USAGETYPE:xs:nonNegativeInteger? SUBCHECK:DGDecimal2? DISCOUNTTYPE:xs:nonNegativeInteger? DISCOUNTPERCENT:DGDecimal2? DISCOUNTSUM:DGDecimal2? PARTPAYTYPE:xs:nonNegativeInteger? PARTPAYPERCENT:DGDecimal2? PARTPAYSUM:DGDecimal2? PARTPAYORDPREPAYNUM:DGStr128?',
  CPay: 'ROW:TROWSPAY!*',
  TROWSPAY: 'PAYFORMCD:xs:nonNegativeInteger! PAYFORMNM:xs:string! SUM:DGDecimal2? PROVIDED:DGDecimal2? REMAINS:DGDecimal2? PAYSYS:CPaySys?',
  CPaySys: 'ROW:TROWSPAYSYS!*',
  TROWSPAYSYS:
    'TAXNUM:DGStr128? NAME:xs:string? ACQUIREID:DGStr128? ACQUIREPN:DGStr128? ACQUIRENM:xs:string? ACQUIRETRANSID:DGStr128? POSTRANSDATE:DGDateTime? POSTRANSNUM:DGStr128? DEVICEID:DGStr128? EPZDETAILS:DGStr128? AUTHCD:DGStr64? CLIENTINFO:DGStr256? SUM:DGDecimal2? COMMISSION:DGDecimal2?',
  CTax: 'ROW:TROWSTAX!*',
  // марки акцизу в рядку чека (check01.xsd: CExciseLabels → ROW → EXCISELABEL, серія й номер марки, до 64 знаків)
  CExciseLabels: 'ROW:TROWSEXCISELABEL!*',
  TROWSEXCISELABEL: 'EXCISELABEL:DGStr64!',
  TROWSTAX: 'TYPE:xs:nonNegativeInteger! NAME:DGStr64! LETTER:DGStr1? PRC:DGDecimal2! SIGN:xs:boolean? TURNOVER:DGDecimal2! TURNOVERDISCOUNT:DGDecimal2? SOURCESUM:DGDecimal2? SUM:DGDecimal2!',
  CBody: 'ROW:TROWSBODY!*',
  TROWSBODY:
    'CODE:DGStr64? BARCODE:DGStr64? UKTZED:DGStr15? DKPP:DGStr15? NAME:DGStr1024? DESCRIPTION:xs:string? UNITCD:DGNum5? UNITNM:DGStr64? AMOUNT:DGDecimal3_R? TOBACCOWEIGHT:DGDecimal3_R? TOBACCOQT:DGNum5? ALCOSTRENGTH:DGDecimal3_R? ALCOVOL:DGDecimal3_R? PRICE:DGDecimal2? LETTERS:DGStr15? COST:DGDecimal2? RECIPIENTNM:xs:string? RECIPIENTIPN:DGHIPN0? BANKCD:DGStr15? BANKNM:xs:string? BANKRS:DGStr64? PAYDETAILS:xs:string? PAYPURPOSE:DGStr128? PAYERNM:xs:string? PAYERIPN:DGHIPN0? PAYERPACTNUM:xs:string? PAYDETAILSP:xs:string? BASISPAY:xs:string? PTKSDEPTNUM:DGStr128? PROVIDERNM:xs:string? PROVIDERTIN:DGDrfo? PROVIDERRCPRS:DGStr64? TRANSFERID:DGStr128? PAYOUTTYPE:DGStr1? FUELORDERNUM:DGStr128? FUELUNITNM:xs:string? FUELTANKNUM:DGStr64? FUELCOLUMNNUM:DGStr64? FUELFAUCETNUM:DGStr64? FUELSALESIGN:xs:boolean? VALCD:xs:positiveInteger? VALSYMCD:DGStr64? VALNM:xs:string? VALOPERTYPE:xs:nonNegativeInteger? VALOUTCD:xs:positiveInteger? VALOUTSYMCD:DGStr64? VALOUTNM:xs:string? VALCOURSE:DGDecimal8_R? VALCOURSEDATE:DGDateTime? VALFOREIGNSUM:DGDecimal2? VALNATIONALSUM:DGDecimal2? VALCOMMISSION:DGDecimal2? VALOPERCNT:DGNum5? VALREFUSESELL:xs:boolean? PWNDIR:xs:boolean? USAGETYPE:xs:nonNegativeInteger? DISCOUNTTYPE:xs:nonNegativeInteger? SUBTOTAL:DGDecimal2? DISCOUNTNUM:xs:positiveInteger? DISCOUNTTAX:DGStr1? DISCOUNTPERCENT:DGDecimal2? DISCOUNTSUM:DGDecimal2? PARTPAYSUM:DGDecimal2? COMMENT:xs:string? EXCISELABELS:CExciseLabels?',
  ZREP: 'ZREPHEAD:ZHead! ZREPREALIZ:ZPay? ZREPRETURN:ZPay? ZREPCASH:ZCash? ZREPVAL:ZVal? ZREPFUEL:ZFuel? ZREPBODY:ZBody?',
  ZHead:
    'UID:xs:string! TIN:DGDrfo! IPN:DGHIPN0? ORGNM:DGStr256! POINTNM:DGStr256! POINTADDR:DGStr256? ORDERDATE:DGDate! ORDERTIME:DGTime! ORDERNUM:xs:positiveInteger! CASHDESKNUM:xs:positiveInteger! CASHREGISTERNUM:xs:positiveInteger! CASHIER:DGStr128? VER:xs:integer! ORDERTAXNUM:DGStr128? OFFLINE:xs:boolean? PREVDOCHASH:DGStr64? REVOKED:xs:boolean? TESTING:xs:boolean?',
  ZPay: 'SUM:DGDecimal2! PWNSUMISSUED:DGDecimal2? PWNSUMRECEIVED:DGDecimal2? RNDSUM:DGDecimal2? NORNDSUM:DGDecimal2? ORDERSCNT:xs:nonNegativeInteger! PWNORDERSCNTISSUED:xs:nonNegativeInteger? PWNORDERSCNTRECEIVED:xs:nonNegativeInteger? TOTALCURRENCYCOST:xs:nonNegativeInteger? TOTALCURRENCYSUM:DGDecimal2? TOTALCURRENCYCOMMISSION:DGDecimal2? PAYFORMS:ZPayForms? TAXES:ZTax?',
  ZPayForms: 'ROW:TROWSPAYFORMS!*',
  TROWSPAYFORMS: 'PAYFORMCD:DGDecimal0! PAYFORMNM:xs:string! SUM:DGDecimal2!',
  ZTax: 'ROW:ZTROWSTAX!*',
  ZTROWSTAX: 'TYPE:DGDecimal0! NAME:DGStr64! LETTER:DGStr1? PRC:DGDecimal2! SIGN:xs:boolean? TURNOVER:DGDecimal2! TURNOVERDISCOUNT:DGDecimal2? SOURCESUM:DGDecimal2? SUM:DGDecimal2!',
  ZBody: 'SERVICEINPUT:DGDecimal2? SERVICEOUTPUT:DGDecimal2? VEHICLERN:DGStr64?',
}

const DATE =
  /^(((((0[1-9]|[1-2][0-9])(0(1|[3-9])|1[0-2]))|(30(0(1|[3-9])|1[0-2]))|(31(01|03|05|07|08|10|12)))(19|20)\d{2})|((0[1-9]|[1-2][0-9])02(19|20)(([02468][048])|([13579][26])))|((0[1-9]|[1-2][0-8]|19)02(19|20)(([02468][1235679])|([13579][013457890]))))$/
const SIMPLE = {
  'xs:string': () => true,
  'xs:boolean': (v) => v === 'true' || v === 'false',
  'xs:integer': (v) => /^-?\d+$/.test(v),
  'xs:nonNegativeInteger': (v) => /^\d+$/.test(v),
  'xs:positiveInteger': (v) => /^\d+$/.test(v) && BigInt(v) > 0n,
  DGDrfo: (v) => v.length <= 10 && /^([0-9]{5,10}|[АБВГДЕЄЖЗИІКЛМНОПРСТУФХЦЧШЩЮЯ]{2}[0-9]{6}|[0-9]{9})$/.test(v),
  DGHIPN0: (v) => /^((0)|([0-9]{6,12})|([АБВГДЕЄЖЗИІКЛМНОПРСТУФХЦЧШЩЮЯ]{2}[0-9]{6}))$/.test(v),
  DGDate: (v) => v.length === 8 && DATE.test(v),
  DGDateTime: (v) => v.length === 14 && DATE.test(v.slice(0, 8)) && /^(([0-1][0-9])|(2[0-3]))[0-5][0-9][0-5][0-9]$/.test(v.slice(8)),
  DGTime: (v) => /^(([0-1][0-9])|(2[0-3]))[0-5][0-9][0-5][0-9]$/.test(v),
  DGDecimal0: (v) => /^-?[0-9]+(\.0{1,2})?$/.test(v),
  DGDecimal2: (v) => /^-?[0-9]+\.[0-9]{2}$/.test(v),
  DGDecimal3_R: (v) => /^-?[0-9]+(\.[0-9]{1,3})?$/.test(v),
  DGNum5: (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 99999,
  DGStr1: (v) => v.length <= 1,
  DGStr15: (v) => v.length <= 15,
  DGStr64: (v) => v.length <= 64,
  DGStr128: (v) => v.length <= 128,
  DGStr256: (v) => v.length <= 256,
  DGStr1024: (v) => v.length <= 1024,
}

/** Простий розбір нашого XML (без змішаного вмісту): { name, attrs, children, text }. */
function parse(xml) {
  const body = xml.replace(/^<\?xml[^>]*\?>/, '')
  const re = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g
  const stack = [{ name: '#root', children: [], text: '' }]
  let m
  while ((m = re.exec(body))) {
    const [, closing, name, attrs, selfClosing, text] = m
    const top = stack[stack.length - 1]
    if (text !== undefined) {
      top.text += text
      continue
    }
    if (closing) {
      if (top.name !== name) throw new Error(`закривальний </${name}> замість </${top.name}>`)
      stack.pop()
      continue
    }
    const node = { name, attrs: Object.fromEntries([...attrs.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]])), children: [], text: '' }
    top.children.push(node)
    if (!selfClosing) stack.push(node)
  }
  if (stack.length !== 1) throw new Error('незакритий елемент')
  if (stack[0].children.length !== 1) throw new Error('має бути один корінь')
  return stack[0].children[0]
}

const unescape = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

function check(node, type, where, errors) {
  const seq = SEQUENCES[type]
  if (!seq) {
    const test = SIMPLE[type]
    if (!test) return errors.push(`${where}: тип ${type} не описано в перевірці`)
    if (node.children.length) return errors.push(`${where}: очікувався текст`)
    const value = unescape(node.text)
    if (!test(value)) errors.push(`${where}: «${value}» не відповідає ${type}`)
    return
  }
  const items = seq.split(' ').map((s) => {
    const [, name, t, flag, many] = s.match(/^([A-Z]+):(.+?)([!?])(\*?)$/)
    return { name, type: t, required: flag === '!', many: Boolean(many) }
  })
  let i = 0
  for (const item of items) {
    let count = 0
    while (i < node.children.length && node.children[i].name === item.name) {
      const child = node.children[i]
      if (item.name === 'ROW' && !/^\d+$/.test(child.attrs.ROWNUM ?? '')) errors.push(`${where}/ROW: немає ROWNUM`)
      check(child, item.type, `${where}/${item.name}`, errors)
      count += 1
      i += 1
      if (!item.many) break
    }
    if (item.required && count === 0) errors.push(`${where}: немає обов’язкового ${item.name}`)
  }
  if (i < node.children.length) errors.push(`${where}: зайвий або не на своєму місці <${node.children[i].name}>`)
  if (node.children.length === 0 && items.some((x) => x.required)) errors.push(`${where}: порожній`)
}

/** Помилки XML документа за схемою ДПС ([] — усе правильно). */
export function validateDpsXml(xml) {
  const errors = []
  let tree
  try {
    tree = parse(xml)
  } catch (error) {
    return [`XML не розбирається: ${error.message}`]
  }
  if (tree.name !== 'CHECK' && tree.name !== 'ZREP') return [`невідомий корінь ${tree.name}`]
  check(tree, tree.name, tree.name, errors)
  return errors
}
