# Прямая подача F0103309 в ДПС через публичный API Электронного кабинета: точный рецепт

Дата исследования: 15.11.2026. В ДПС ничего не отправлялось, нигде не выполнялся вход, код проекта не менялся.
Метки: **[ПРОВЕРЕНО]** — видел сам (официальный текст или локальный запуск нашей библиотеки); **[ВТОРИЧНЫЙ]** — открытый код или сообщения третьих лиц; **[ВЫВОД]** — моё заключение, не проверено на живой ДПС.

---

## 0. Коротко

1. `contentBase64` — это **транспортный контейнер** по приказу ГНАУ № 499: `TRANSPORTABLE` (заголовок) + `CERTCRYPT` (сертификат шифрования ФОП) + `UA1_CRYPT` (конверт CMS EnvelopedData на сертификат шифрования ДПС), а внутри конверта лежит `UA1_SIGN` + CAdES(XML). Голый CMS-конверт кабинет не принимает (`ERROR_DECRYPT`) [ВТОРИЧНЫЙ: реальная подача F0103309 из Odoo-модуля l10n_ua, 19.10.2026].
2. В **нашей** копии ИИТ EUSignCP (`public/eusign`) есть всё нужное: `SignDataInternal`, `EnvelopDataEx`, `EnvelopDataToRecipientsWithDynamicKey`, `CtxEnvelopData*`, `AppendTransportHeader(Ex)`, `AppendCryptoHeader`, `ParseTransportHeader`, `ParseCryptoHeader`, `DevelopData`, `GetOwnCertificate`. Я загрузил библиотеку в Node и проверил, какие байты дают функции заголовков [ПРОВЕРЕНО].
3. Нужен **сертификат согласования ключей (шифрования) ФОП**. Если у КЕП есть только сертификат подписи, подавать через API нельзя: нечем заполнить `CERTCRYPT`, и ДПС не сможет зашифровать квитанции [ВЫВОД, опирается на официальный текст Держстата и на эталонные реализации].
4. Тестового контура для `/report` нет. Безопасная «боевая» проверка всей цепочки — подать **F1300208** («Запит про отримання витягу щодо стану розрахунків»). Это настоящий, но безвредный документ: в ответ приходят квитанции и выписка [ВЫВОД].

---

## 1. Точный формат `contentBase64`

### 1.1. Что говорит официальный текст (приказ ГНАУ 12.07.2010 № 499) [ПРОВЕРЕНО]

Текст открыт с zakon.rada.gov.ua (версия для печати): https://zakon.rada.gov.ua/rada/show/v0499225-10/print

- **Блок:** сигнатура ASCII, затем `0x00`, затем 4 байта длины, затем данные. Сигнатуры: `XXX_CRYPT` (зашифрованный документ), `XXX_SIGN` («буфер підпису та підписаних даних», то есть CMS SignedData с вложенными данными), `XXX_STAMP` (метка времени). `XXX` — код ЦСК; на практике везде `UA1`.
- **Заголовок `TRANSPORTABLE`:** `TRANSPORTABLE`, `0x00`, «4-байтовий розмір транспортного заголовка без врахування довжини сигнатури і 0-символа», затем строки `<Тег>=<Значення>` с CR/LF.
- **Теги и обязательность по тексту 499:**

| Тег | Смысл | Обяз. по 499 |
|---|---|---|
| FILENAME | имя файла (Win1251, «у верхньому регістрі») | Так |
| SND_NAME | имя отправителя | Ні |
| SND_EMAIL | e-mail отправителя | Ні |
| RCV_NAME | наименование получателя | Ні |
| RCV_EMAIL | e-mail получателя | Так |
| PRG_TYPE | название ПО, до 10 символов | Так |
| PRG_VER | версия ПО | Ні |
| SND_DATE | `YYYYMMDDHHNNSS` | Так |
| CERTYPE | код ЦСК (`UA1`) | Так |
| CRC32_SIGN / CRC32_FILE | CRC32 блоков | Так |
| SUBJECT | тип документа | Так |
| GET_STAMP | просить метку времени в ответ | Ні |
| RESULT | 0/1/2 (в ответах) | Ні |

  Тега `EDRPOU` в таблице 499 нет, хотя в тексте сказано «Ідентифікаційний код … (далі — ЄДРПОУ)». Блока `CERTCRYPT` в 499 тоже нет: его добавили позже (см. 1.2).
- **Сообщение «Документ» (от плательщика в ДПС):** «1. Підпис відправника. 2. Транспортний заголовок документа. 3. Блок даних, зашифрований на одержувача, містить підписи платника податків і блок з документом у форматі XML». Подписи внутри идут по порядку: бухгалтер → директор → печать → печать филиала → XML. ФОП ставит одну подпись.
- **Ответы ДПС («Відповідь на документ», квитанции):** «Підпис податкового органу; Транспортний заголовок; Блок, зашифрований на платника податків, містить підписи і текст відповіді». Если в заголовке есть `GET_STAMP=1`, сверху ещё метка времени.
- Лимит для e-mail: 10 МБ, одно вложение на письмо.

**Важно:** на практике API кабинета и эталонное ПО **не** выполняют буквально таблицу обязательных тегов (CRC32, SUBJECT, RCV_EMAIL). Собственная функция ИИТ `AppendTransportHeader` их тоже не пишет (см. 2.2).

### 1.2. CERTCRYPT: официальный источник — производный формат Держстата [ПРОВЕРЕНО]

«Уніфікований формат транспортного повідомлення» в Порядке подачи отчётности в органы статистики (додаток 1) — прямая копия формата 499 с дополнениями. PDF: https://api-cf.dtkt.ua/documents/download/pdf/1237.1666.1
- Блок `XXX_CERTCRYPT` — «сертифікат шифрування».
- «Якщо в транспортному повідомленні присутня секція CERTCRYPT, вихідні документи системи (квитанції …) шифруються за допомогою отриманого сертифіката шифрування. Якщо відсутня — для шифрування використовується сертифікат із підпису документа».
- Там же блок требуется «усередині зашифрованого блоку, але перед першим підписом». **Для ДПС на практике иначе:** `CERTCRYPT` ставят **снаружи**, перед `UA1_CRYPT` (см. 1.3).
- Обязательные теги у Держстата: только FILENAME, EDRPOU, PRG_TYPE. Это ближе к тому, что реально пишут программы для ДПС.

### 1.3. Как это делают работающие реализации

**(а) Odoo-модуль `NadozirnySvyatoslav/l10n_ua`.** Реальная подача декларации ЄП F0103309 через этот же API, 19.10.2026 [ВТОРИЧНЫЙ]
- Код: https://github.com/NadozirnySvyatoslav/l10n_ua/blob/19.0/l10n_ua_sign/static/src/js/kep_sign_service.js (функция `buildDpsTransport`), отправка: `l10n_ua_tax_cabinet/models/l10n_ua_tax_cabinet_config.py` (`_post_report`).
- История:
  1. Тело `{"list":[...]}` → **400** «Cannot deserialize instance of ArrayList<InReportDao> out of START_OBJECT». Тело должно быть **голым массивом** `[{"contentBase64","fname"}]` (коммит 98e417cb, PR #445).
  2. Голый CMS-конверт (подпись → EnvelopData) → **200 с `{"status":"ERROR_DECRYPT"}`** (коммит 213295c6, PR #446). HTTP 200 **не** означает приём, нужно смотреть `status`.
  3. После перехода на контейнер в тот же день появился коммит f04a29fb: «квитанція № 2 приходить одразу у вхідну кореспонденцію». Значит, подача, скорее всего, прошла. Прямого «status: OK» в репозитории я не видел [ВЫВОД].
- Их контейнер (библиотека ИИТ в браузере, @it-enterprise):
  ```
  signed   = SignDataInternal(appendCert=true, xml)                       // CAdES, данные внутри
  inner    = "UA1_SIGN\0" + u32le(len(signed)) + signed
  envelope = EnvelopData([certДПС_шифрование], inner, signData=false, appendCert=false)
  header   = "PRG_TYPE=Odoo l10n_ua\r\nPRG_VER=19.0\r\nFILENAME=<имя №729>\r\nEDRPOU=<РНОКПП>\r\nSTTYPE=1\r\n"
  content  = "TRANSPORTABLE\0" + u32le(len(header)) + header
           + "CERTCRYPT\0"     + u32le(len(certШифрФОП)) + certШифрФОП
           + "UA1_CRYPT\0"     + u32le(len(envelope)) + envelope
  ```
  Внешней подписи нет. Нет CERTYPE, SND_DATE и RCV_EMAIL. Заголовок без завершающего `\0`.

**(б) `GorulkoAV/EUSignDFS`** — обёртка над EUSignCP.DLL, на неё ссылается Odoo как на «референсну» [ВТОРИЧНЫЙ]
- https://github.com/GorulkoAV/EUSignDFS/blob/master/DFSPackHelper.cs
- Та же схема: файл `UA1_SIGN` (= `SignDataInternal(true)`) → `EnvelopData(issuer, serial ДПС)` → `TRANSPORTABLE` (`PRG_TYPE`, `PRG_VER`, `FILENAME`, `EDRPOU=subjEDRPOUCode`, `STTYPE=1`) + `CERTCRYPT` (собственный сертификат с keyUsage = 16, то есть keyAgreement) + `UA1_CRYPT`.
- `DevelopFile` разбирает **ответы ДПС** той же структурой: `TRANSPORTABLE` → `CERTCRYPT` → `UA1_CRYPT` → `DevelopData` → снять 13 байт (`UA1_SIGN\0` + длина) → `VerifyDataInternal`.

**(в) `dstucrypt/agent` + `jkurwa`** (Node, своя криптография) [ВТОРИЧНЫЙ]
- https://github.com/dstucrypt/agent/blob/master/agent.js (`do_sc`, `upload`), https://github.com/dstucrypt/jkurwa/blob/master/lib/util/transport.js, `lib/models/Message.js` (`as_transport`), `lib/app/ctx.js` (`pipe`)
- Цепочка с `--tax --email`: **sign → encrypt (+CERTCRYPT) → sign**, на каждом слое свой `TRANSPORTABLE`:
  ```
  L1 = TRANSPORTABLE(h) + UA1_SIGN(CAdES(xml))
  L2 = TRANSPORTABLE(h) + CERTCRYPT(сертификат шифрования отправителя) + UA1_CRYPT(Enveloped(L1))
  L3 = TRANSPORTABLE(h) + UA1_SIGN(CAdES(L2))        ← это и уходит
  h  = CERTYPE=UA1, RCV_NAME=<O из сертификата>, PRG_TYPE=TRANSPORT GATE, PRG_VER=1.0.0,
       SND_DATE=YYYYMMDDHHMMSS, FILENAME=<имя>, EDRPOU=<код>, RCV_EMAIL=<email> [, ENCODING=WIN]
  ```
  В заголовке длина **включает** завершающий `\0`. Есть `--upload_url`: отправляет `[{"fname","contentBase64"}]` (коммит «upload report to api»), то есть кабинетный API. Подтверждений успешной подачи этим путём в issues нет.
  L3 со внешней подписью соответствует пункту «1. Підпис відправника» из 499 буквально.

### 1.4. Рекомендуемый рецепт для EBox [ВЫВОД на основе 1.1–1.3 и локальной проверки 2.2]

Основной вариант — тот, что дал квитанцию № 2 у Odoo (без внешней подписи):

1. `xml` — байты F0103309 в windows-1251. Имя по стандарту № 729, например `15010000000001F0103309100000000140920261501.xml` (имя файла верхним регистром, как требует 499; буквы в нём и так заглавные).
2. Прочитать ключ ФОП (оба сертификата: подписи и шифрования). Сохранить в хранилище библиотеки сертификат шифрования ДПС для API (`EK_S_NEW_2025_2.cer`, https://tax.gov.ua/data/files/574408.cer; ранее проверено на странице «Єдина адреса»).
3. `signed = SignDataInternal(true, xml, false)` — CAdES с данными и сертификатом внутри. CAdES-T с меткой времени допустим; можно взять наш нынешний режим ПРРО.
4. `inner = AppendCryptoHeader('UA1', EU_HEADER_PART_TYPE_SIGNED=1, signed)` → `UA1_SIGN\0 len signed`.
5. `env = EnvelopDataEx([issuerДПС], [serialДПС], false, inner, false)` — статическое согласование ключа ФОП. Альтернатива: `CtxEnvelopDataWithSettings2(...)` с флагами отключения проверки сертификата получателя офлайн (см. 2.3).
6. `cryptBlock = AppendCryptoHeader('UA1', 2, env)` → `UA1_CRYPT\0 len env`.
7. `certBlock = AppendCryptoHeader('UA1', 4, certШифрФОП)` → `CERTCRYPT\0 len cert`.
8. `content = AppendTransportHeaderEx('UA1', 'EBox', '<версия>', null, fname, '', certФОП, certBlock + cryptBlock)`. Либо собрать заголовок вручную, чтобы точно задать `EDRPOU=<РНОКПП ФОП>`. Итоговые байты:
   ```
   "TRANSPORTABLE\0" u32le(N)
   "CERTYPE=UA1\r\nRCV_NAME=…\r\nEDRPOU=<РНОКПП>\r\nFILENAME=<fname>\r\nRCV_EMAIL=\r\nPRG_TYPE=EBox\r\nPRG_VER=…\r\nSND_DATE=YYYYMMDDHHMMSS\r\n\0"
   "CERTCRYPT\0" u32le(len) <DER сертификата шифрования ФОП>
   "UA1_CRYPT\0" u32le(len) <CMS EnvelopedData( "UA1_SIGN\0" u32le(len) <CMS SignedData(xml)> )>
   ```
   (N — длина строк, включая последний `\0`. Так делает сама ИИТ, см. 2.2.)
9. `POST https://cabinet.tax.gov.ua/cabinet/public/api/exchange/report`, `Content-Type: application/json`, тело — **массив** `[{"contentBase64": base64(content), "fname": fname}]`. `fname` должен совпадать с `FILENAME`.
10. Успех — только `status == "OK"` (плюс `kvt1Base64`). `ERROR_DECRYPT` → проблема с контейнером или конвертом. `ERROR_SERTIF_ORG` → подписант не совпадает с плательщиком (TIN в XML ≠ РНОКПП в сертификате). `ERROR_XSD` → схема.

Запасной вариант, если основной даст `ERROR_DECRYPT` или `ERROR_SERTIF`: добавить внешнюю подпись по 499 и agent — `content2 = TRANSPORTABLE(h) + UA1_SIGN(SignDataInternal(true, content))`.

Про `Authorization`: Odoo добавляет к `/report` заголовок `Authorization` (CAdES-подпись РНОКПП в base64, как в приватном API). В описании `/report` его нет. Добавлять его безвредно, и EBox уже умеет это делать [ВЫВОД].

---

## 2. Функции ИИТ EUSignCP в нашей копии (`C:\EBox\public\eusign`)

Версии в файлах: `euscpm.js` содержит строки 1.3.74 и 1.3.1.222, `euscpt.js` — 1.3.9. Ниже обёртки из `euscpm.js` (номер строки — начало функции) [ПРОВЕРЕНО].

### 2.1. Подпись и шифрование
| Функция (строка) | Сигнатура | Примечание |
|---|---|---|
| `SignDataInternal` (3364) | `(appendCert, data, asBase64String)` | уже используем для ПРРО |
| `VerifyDataInternal` (3398) | `(sign)` → EndUserSignInfo (`GetOwnerInfo`, `GetTimeInfo`, `GetData`) | |
| `EnvelopDataEx` (5534) | `(recipientCertIssuers[], recipientCertSerials[], signData, data, asBase64String)` | статический ключ (ключ шифрования ФОП); сертификат получателя ищется в хранилище по issuer+serial, сначала нужен `SaveCertificate(certДПС)` |
| `EnvelopDataToRecipientsWithDynamicKey` (5606) | `(recipientCertificates[], signData, appendCert, data, asBase64String)` | динамический (эфемерный) ключ, сертификаты получателей передаются байтами |
| `EnvelopDataRSAEx` (5651) | `(contentEncAlgoType, issuers[], serials[], signData, data, asBase64String)` | RSA, нам не нужно |
| `DevelopData` (5573) | `(data)` → EndUserSenderInfo (`GetOwnerInfo`, `GetTimeInfo`, `GetData`) | расшифровка квитанций |
| `IsEnvelopedData` (5509) | `(enveloped)` | |
| `AppendRecipient` (6027) | `(prevEnvData, recipient, asBase64String)` | |
| `CtxEnvelopData` (5691) | `(ctx, recipientCertificates[], recipientAppendType, signData, appendCert, data, asBase64String)` | `recipientAppendType`: 1 = BY_ISSUER_SERIAL, 2 = BY_KEY_ID |
| `CtxEnvelopDataWithDynamicKey` (5775) | те же параметры | |
| `CtxEnvelopDataWithSettings2` | `(ctx, useDynamicKey, contentEncAlgoType, recipientCertificates[], recipientAppendType, checkRecipientCertsOffline, checkRecipientCertsNoCRL, noRecipientCertsCertCheck, signData, noTSP, appendCert, data, asBase64String)` | **удобно для офлайн-режима сервера** |
| `CtxDevelopData` (5734) | `(ctx, data, senderCert)` | |
| `CtxGetSenderInfo` / `CtxGetRecipientsCount` / `CtxGetRecipientInfo` | | диагностика конверта |

Простой функции `EnvelopData(...)` (как в новом npm-пакете @it-enterprise, который использует Odoo) **в нашей копии нет**. Есть `EnvelopDataEx` и Ctx-варианты.

### 2.2. Транспортные заголовки — локальная проверка [ПРОВЕРЕНО]

Я загрузил `euscpt.js`, `euscpm.js` и `euscp.js` в `node:vm` (офлайн, без сети, без ключа) и вызвал функции с тестовым сертификатом «TSP-сервер КНЕДП ДПС» из `CACertificates.p7b` и данными `PAYLOAD`:

```
AppendTransportHeaderEx('UA1','EBox','1.0',null,'test.xml','client@example.com',cert,data) →
"TRANSPORTABLE\0" <u32le 0xB1>
"CERTYPE=UA1\r\nRCV_NAME=Державна податкова служба України\r\nEDRPOU=43005393\r\nFILENAME=test.xml\r\n
 RCV_EMAIL=client@example.com\r\nPRG_TYPE=EBox\r\nPRG_VER=1.0\r\nSND_DATE=20261115001215\r\n\0" "PAYLOAD"

AppendTransportHeader('UA1', fname, email, cert, data) → то же, но PRG_TYPE=«ІІТ Користувач ЦСК-1. Бібліотека підпису», PRG_VER=1.3.1
AppendCryptoHeader('UA1',1,d) → "UA1_SIGN\0"  u32le d
AppendCryptoHeader('UA1',2,d) → "UA1_CRYPT\0" u32le d
AppendCryptoHeader('UA1',4,d) → "CERTCRYPT\0" u32le d      (без префикса UA1_!)
AppendCryptoHeader('UA1',3,d) → "UA1_CRYPT\0"…             (тип 3 STAMPED даёт тот же тег — не использовать)
ParseTransportHeader(x) → {GetReceiptNumber(): 0, GetCryptoData(): данные после заголовка}
ParseCryptoHeader(x)    → {CAType:'UA1', headerType:2, headerSize:14, cryptoData}
```

Выводы:
- Длина в `TRANSPORTABLE` у ИИТ **включает** завершающий `\0` (как в jkurwa).
- `RCV_NAME` и `EDRPOU` ИИТ берёт **из переданного сертификата** (`clientCert`): организация и ЕДРПОУ субъекта. Для ФОП в сертификате обычно нет ЕДРПОУ, есть только ДРФО. Что ИИТ запишет тогда — не проверено. Надёжнее собирать заголовок вручную с `EDRPOU=<РНОКПП>` [ВЫВОД].
- CRC32_*, SUBJECT, STTYPE ИИТ не пишет.
- `ParseTransportHeader` возвращает номер квитанции, то есть рассчитан на ответы ДПС.

Константы (`euscpt.js`): `EU_HEADER_CA_TYPE="UA1"`, `EU_HEADER_PART_TYPE_SIGNED=1`, `_ENCRYPTED=2`, `_STAMPED=3`, `_CERTCRYPT=4`; `EU_KEY_USAGE_KEY_AGREEMENT=0x10`; `EU_CERT_KEY_TYPE_DSTU4145=1`; `EU_RECIPIENT_APPEND_TYPE_BY_ISSUER_SERIAL=1`, `_BY_KEY_ID=2`; `EU_CONTENT_ENC_ALGO_GOST28147_CFB=2`, `_DSTU7624_256_OFB=8`, `_CFB=9`.

### 2.3. Сертификаты владельца
- `EnumOwnCertificates(index)` → EndUserCertificateInfoEx (`GetKeyUsageType()`, `GetPublicKeyType()`, `GetSubjDRFOCode()`, `GetSubjEDRPOUCode()`, `GetIssuer()`, `GetSerial()`, `GetKeyUsage()` и т.д.).
- `GetOwnCertificate(keyType, keyUsage)` (1875) → EndUserCertificate (`GetInfoEx()`, `.data` — DER). Для шифрования: `GetOwnCertificate(EU_CERT_KEY_TYPE_DSTU4145, EU_KEY_USAGE_KEY_AGREEMENT)`.
- `GetCertificate(issuer, serial)`, `SaveCertificate(s)`, `GetPrivateKeyOwnerInfo()`, `ResetPrivateKey()`.

### 2.4. Особенности нашего сервера, которые повлияют на реализацию [ВЫВОД]
- `server/fiscal/signer-worker.js` работает **офлайн** (`SetOfflineMode(true)`), CMP выключен, OCSP не настроен. При шифровании библиотека проверяет сертификат получателя (ДПС), и без CRL/OCSP это может дать ошибку. Тогда нужен `CtxEnvelopDataWithSettings2(..., checkRecipientCertsOffline / NoCRL / noRecipientCertsCertCheck = true, ...)` или разрешённый OCSP ДПС. Проверить на тестовом ключе.
- Сертификат шифрования ФОП должен попасть в хранилище. В Key-6.dat сертификатов нет: мы берём их из `material.certificates`, загруженных пользователем, а CMP выключен. Значит, при загрузке КЕП нужно сохранять **оба** сертификата: подписи и шифрования.
- Для JKS (ПриватБанк) `withKey` открывает **первый** подходящий alias. Если ключ шифрования лежит в другом alias, его придётся читать отдельно.

---

## 3. Нужен ли сертификат шифрования (согласования ключей) ФОП

- Статический конверт (`EnvelopDataEx`, `CtxEnvelopData`; так делают EUSignDFS и Odoo) **требует закрытый ключ согласования ФОП и его сертификат** [ПРОВЕРЕНО по коду: конверт строится от «own key»; EUSignDFS явно требует keyUsageBits = 16].
- Блок `CERTCRYPT` — это и есть сертификат шифрования отправителя. По тексту Держстата (1.2) на него шифруются квитанции. Без него ДПС берёт «сертифікат із підпису». Сертификат подписи ДСТУ 4145 обычно не годится для согласования ключей, поэтому квитанции, скорее всего, не будут сформированы или зашифрованы (`NOT_KVT`?) [ВЫВОД].
- Динамический ключ (`EnvelopDataToRecipientsWithDynamicKey`) технически позволяет зашифровать **без** ключа шифрования ФОП. Но `CERTCRYPT` всё равно нечем заполнить, а примут ли такой конверт, неизвестно [ВЫВОД, не проверено].
- **Итог:** для кнопки «Сформувати і подати» требуем КЕП с двумя сертификатами. Ключи ДСТУ 4145 от КНЕДП ДПС, ПриватБанка, «Україна» и др. обычно такие (Key-6.dat с двумя ключами). У облачных и мобильных КЕП (Дія.Підпис, SmartID, monoКЕП) ключа шифрования может не быть, и они к тому же не лежат файлом на нашем сервере.
- **Как проверить:** после `ReadPrivateKeyBinary` вызвать `GetOwnCertificate(EU_CERT_KEY_TYPE_DSTU4145, EU_KEY_USAGE_KEY_AGREEMENT)`: `null` → подавать нельзя. Или перебрать `EnumOwnCertificates(i)` и проверить `GetKeyUsageType() & 0x10`. Проверку стоит делать при загрузке КЕП (вкладка «Ключ КЕП») и показывать: «Ключ підходить для подання звітності / ні». Odoo делает так же: `ownKeyAgreementCert` → понятная ошибка «У ключі немає сертифіката шифрування».

---

## 4. Ответ API и квитанции

- **Ответ `/report`** (описание API) [ПРОВЕРЕНО: https://cabinet.tax.gov.ua/help/api.html]: HTTP 200 → `ReturnReport { id, kvt1Base64, kvt1Fname, kvtList[ReturnKvt{numKvt, finalKvt, kvtBase64, kvtFname, status −1/0/1}], message, status }`. Значения `status`: OK, ERROR, ERROR_DECRYPT, ERROR_STRUCT_REPORT, ERROR_LINKED_DOCS, ERROR_DB, ERROR_SERTIF_ORG, ERROR_SERTIF, ERROR_XSD, NOT_KVT. Описаны также 201/401/403/404 без тела. По опыту Odoo кабинет может вернуть массив по одному элементу на файл; нужно разбирать оба варианта [ВТОРИЧНЫЙ].
- **`kvt_by_id`**: тело `{"encryptedId": "..."}`. Откуда брать `encryptedId` (это не `id`: тип строка, а `id` — int64), в описании не сказано [ПРОВЕРЕНО, что не сказано].
- **Формат `kvt1Base64`** [ВЫВОД, не проверено вживую]: по 499 и `DevelopFile` в EUSignDFS ответ ДПС — тот же транспортный формат: `TRANSPORTABLE` (с `KVTNUM`/`RESULT`; `ParseTransportHeader` возвращает номер квитанции) + `CERTCRYPT` (сертификат шифрования ДПС) + `UA1_CRYPT`, зашифрованный **на сертификат из нашего CERTCRYPT**. Внутри `UA1_SIGN` + CAdES(XML квитанции), подписанный технологическим ключом ДПС (для API — `EK_S_NEW_2025_1.cer`, https://tax.gov.ua/data/files/574407.cer). Расшифровка: `ParseTransportHeader` → `ParseCryptoHeader` по циклу (пропустить `CERTCRYPT`) → `DevelopData(env)` (нужен **ключ шифрования ФОП**) → `ParseCryptoHeader` (`UA1_SIGN`) → `VerifyDataInternal` → XML квитанции. Проверить: подписант = ДПС, сертификат = EK_S_NEW_2025_1 (или его цепочка до КНЕДП ДПС из CACertificates.p7b). Odoo не расшифровывает: сохраняет `kvt*Base64` как файлы.
- **Обходной путь без расшифровки** [ВТОРИЧНЫЙ: Odoo, коммит f04a29fb]: квитанцию № 2 сразу видно во входящих приватного API (`GET /ws/public_api/post/incoming?page=0`, страницы с 0). Затем статус в `reg_doc/list?periodYear=&periodMonth=` (там документ появляется с задержкой), документ с квитанциями — `reg_doc/docs/{year}/{id}`, XML или PDF — `reg_doc/doc/{year}/{id}/xml|pdf`. Авторизация: `Authorization` = CAdES(РНОКПП) base64, EBox уже умеет. Связь по `codRegdocRef = id` подачи или по имени файла в тексте квитанции. Сохранять `id` из ответа `/report`.
- **Юридически** (Порядок № 557): квитанция № 1 — доставка, квитанция № 2 — принят или не принят. Дата подачи — по квитанции № 1, если № 2 положительная. В Odoo «Подано» ставится по квитанции № 1, «Прийнято» — только по № 2 (коммит 87d857d9).

---

## 5. Тестовый контур, проверка без подачи, лимиты, регистрация

- **Тестового контура для `/report` нет** [ПРОВЕРЕНО: в описании API тестовый хост `cabinet.tax.gov.ua:9443` указан только для ПРРО; Odoo тоже пишет «Test environment (port 9443) only supports PRRO operations»].
- **Без подачи можно проверить:**
  1. XML против официальной XSD (`f0103309.xsd` + `common_types.xsd`) локально [ПРОВЕРЕНО ранее, TAX-REPORTING.md 2.1].
  2. Кабинет → «Введення звітності» → «Імпортувати XML з пристрою»: показатели загружаются и проверяются, документ можно удалить, не подписывая [ПРОВЕРЕНО ранее: help/reporting.html]. Это проверка содержимого, не контейнера.
  3. Бесплатное «Спеціалізоване клієнтське ПЗ» ДПС (СКЗ 1.34.9.0) — импорт и проверка формы офлайн.
  4. Контейнер — локальный «круговой» тест: собрать контейнер, затем разобрать `ParseTransportHeader`/`ParseCryptoHeader` и сравнить с эталоном (jkurwa `transport.decode`). Расшифровать можно только ключом ДПС, поэтому для теста можно зашифровать на **собственный** сертификат шифрования и проверить `DevelopData` + `VerifyDataInternal`.
- **Безопасная проверка на живой ДПС** [ВЫВОД]: подать **F1300208** — запрос выписки о состоянии расчётов (для физлиц и ФОП; приказ Минфина № 416 от 20.08.2025, формы обновлены приказом № 462 с 14.01.2026). Документ настоящий, но ни к чему не обязывает. Проверяются тот же контейнер, тот же `/report`, квитанции № 1 и № 2, а ответ (выписка) приходит во входящие. Только потом подавать F0103309. Odoo реализовал такой же запрос для юрлиц (J1300205/J1300208).
  Ещё один вариант — уточняющая декларация, но это уже юридически значимая подача.
- **Повторная подача:** по 499 и Держстату контейнер с тем же именем повторно не принимается (у Держстата это сказано прямо). Новый документ в том же периоде → увеличивать `C_DOC_CNT`, и имя файла изменится [ВЫВОД для ДПС].
- **Лимиты:** в описании API ограничений частоты нет. По 499 для e-mail — 10 МБ на сообщение. Для F0103309 это не важно.
- **Регистрация ПО:** не требуется. Порядок № 557 разрешает «будь-яке програмне забезпечення, яке платник обирає на власний розсуд» [ПРОВЕРЕНО ранее: tax.gov.ua «Приймання та обробка…»]. Отдельного токена у `/report` нет; идентификация — по КЕП внутри контейнера.

---

## 6. Как подают ПриватБанк, monobank, Вчасно, M.E.Doc

- **ПриватБанк** [ВТОРИЧНЫЙ: privatbank.ua/business/elektronnyje-otchety, dev.ua 07.2026]. Отчётность в «Приват24 для бізнесу»: подписать и отправить, получить квитанцию. Ключи на выбор: облачный SmartID, ключи ПриватБанка, КНЕДП ДПС, «Україна». С 07.2026 в приложении Приват24 есть «Податкові декларації» для ФОП 1–3 групп: доход считается по счетам в банке, ФОП проверяет и подписывает SmartID, отчёт «автоматично йде до податкової». **Канал (e-mail шлюз, SOAP или API кабинета) публично не назван.** Банк сам КНЕДП, поэтому его облачный КЕП подписывает на стороне банка [ВЫВОД].
- **monobank:** прямой подачи деклараций из приложения в открытых источниках не нашёл. monoКЕП используется для подписи (в т.ч. в Дії). ФОП обычно подают через Дію или кабинет [ВТОРИЧНЫЙ].
- **Дія:** отдельная услуга «Декларація платника єдиного податку» для ФОП без наёмных работников и не плательщиков НДС. Межведомственная интеграция, не публичный API [ВТОРИЧНЫЙ: diia.gov.ua].
- **Вчасно.Звіт, M.E.Doc, Сота, Арт-Звіт:** каналы публично не описаны. Все они работают через шлюзы ДПС (e-mail `zvit@sta.gov.ua` с сертификатом `STS_2025_2`, SOAP `soap.tax.gov.ua/WebSrvGate/gate.asmx` или API кабинета) в том же формате 499 [НЕ ПРОВЕРЕНО].

---

## 7. Что осталось неизвестным (проверять только на живой ДПС)

1. Обязательны ли `CERTYPE`/`SND_DATE`/`RCV_EMAIL`. Odoo без них, по косвенным данным, прошёл. ИИТ их пишет. Рекомендую писать: от лишних тегов вреда быть не должно.
2. Нужна ли внешняя подпись (вариант agent/499). По Odoo — нет.
3. Принимается ли динамический ключ (`EnvelopDataToRecipientsWithDynamicKey`).
4. Точный формат `kvt1Base64` и смысл `encryptedId`.
5. Что запишет `AppendTransportHeader` в `EDRPOU` для сертификата ФОП без ЕДРПОУ.
6. Сработает ли `EnvelopDataEx` в нашем офлайн-режиме без CRL на сертификат ДПС.

## 8. Реализовано в EBox (15.11.2026)

- **Сервер.** `server/fiscal/signer-worker.js` — операции `filingCheck` (есть ли сертификат шифрования + конверт «туда и обратно» на свой сертификат, ничего не отправляется), `packReport` (CAdES-T, при отсутствии TSP — BES → `UA1_SIGN` → `EnvelopDataEx`, запасной вариант `CtxEnvelopDataWithSettings2` без офлайн-проверки сертификата получателя), `parseContainer` (разбор библиотекой ИИТ).
  `server/dps-transport.js` — заголовок `TRANSPORTABLE` (CERTYPE, EDRPOU = РНОКПП, FILENAME, PRG_TYPE=EBox, PRG_VER, SND_DATE по Киеву; длина включает ` `, как у ИИТ) + `CERTCRYPT` + `UA1_CRYPT`.
  `server/tax.js`: `POST /api/tax/filing-check`, `POST /api/tax/submit` (только владелец сети; `confirm: 'ПОДАТИ'` обязателен; `dryRun` — собрать без отправки; проверки: имя файла по № 729, F0103309, РНОКПП в XML = РНОКПП ключа). Сертификат ДПС берётся с tax.gov.ua (574408.cer, проверка O/CN и срока, кэш). `POST /api/kep/enc-cert` — добавить сертификат шифрования к ключу (поле `encCertData` в зашифрованном материале).
- **Интерфейс.** «Ключ КЕП» → карточка «Подання звітності до ДПС» (проверка + поле «Сертифікат шифрування», если его нет). «Звіти» → декларация в истории → «Подати в ДПС»: окно с данными (платник, РНОКПП, период, доход, налог, сбор), при открытии — dryRun; отправка только кнопкой. Ответ: `OK` → «Надіслано з EBox» (filedAt = день подачи, квитанция № 1 сохраняется в записи `submission`), ошибка → «Не прийнято» и текст ошибки.
- **Проверено:** `node scripts/dps-transport-selftest.mjs [--cert]` — контейнер разбирает сама ИИТ (CERTCRYPT 700 Б, UA1_CRYPT 1500 Б), сертификат ДПС с tax.gov.ua действителен до 29.07.2027; маршруты на локальном сервере (чужая сеть, без подтверждения, имя файла, нет ключа, РНОКПП не совпадает, битый ключ).
- **Не проверено (нужен настоящий ключ владельца):** `filingCheck` и `packReport` с реальным Key-6.dat; ответ живой ДПС. Первая живая подача — только по решению владельца. Квитанцию № 2 EBox пока не забирает (смотреть во входящих кабинета).

## Источники
- Приказ ГНАУ № 499 (официальный текст): https://zakon.rada.gov.ua/rada/show/v0499225-10/print
- Формат Держстата (производный, с CERTCRYPT): https://api-cf.dtkt.ua/documents/download/pdf/1237.1666.1
- API кабинета: https://cabinet.tax.gov.ua/help/api.html ; приватный API: https://cabinet.tax.gov.ua/help/api-registers-int.html
- Odoo l10n_ua (реальная подача F0103309): https://github.com/NadozirnySvyatoslav/l10n_ua — `l10n_ua_sign/static/src/js/kep_sign_service.js`, `l10n_ua_tax_cabinet/models/l10n_ua_tax_cabinet_config.py`, `l10n_ua_tax_cabinet/models/l10n_ua_dps_submit_mixin.py`; PR https://github.com/NadozirnySvyatoslav/l10n_ua/pull/445 и https://github.com/NadozirnySvyatoslav/l10n_ua/pull/446 ; коммиты 98e417cb, 213295c6, f04a29fb, 87d857d9
- EUSignDFS: https://github.com/GorulkoAV/EUSignDFS/blob/master/DFSPackHelper.cs
- dstucrypt/agent: https://github.com/dstucrypt/agent/blob/master/agent.js ; jkurwa: https://github.com/dstucrypt/jkurwa/blob/master/lib/util/transport.js , https://github.com/dstucrypt/jkurwa/blob/master/lib/models/Message.js , https://github.com/dstucrypt/jkurwa/blob/master/lib/app/ctx.js
- Сертификаты ДПС: https://tax.gov.ua/elektronna-zvitnist/platnikam-podatkiv-pro/edina-adresa/ (EK_S_NEW_2025_1 = 574407.cer — подпись квитанций; EK_S_NEW_2025_2 = 574408.cer — шифрование для API)
- Наша библиотека: `C:\EBox\public\eusign\euscpm.js` (строки 1846, 1875, 3364, 3398, 5509–6060, 6737–6880), `euscpt.js` (константы 50–78, 261–287; классы 3981–4060)
- ПриватБанк: https://privatbank.ua/business/elektronnyje-otchety , https://dev.ua/news/novyi-servis-u-pryvat24-dlia-fop-1783940563
- F1300208: https://news.dtkt.ua/accounting/automation/116254-vitiag-shhodo-stanu-rozraxunkiv-z-biudzetom-ta-jesv-v-2026-roci-algoritm-otrimannia-vid-dps

## 9. Дохід для декларації — з Z-звітів ДПС (15.11.2026)

Дохід ФОП береться не з продажів EBox, а з офіційних фіскальних даних: `server/prro-income.js` → фіскальний сервер ДПС ключем власника: `Objects` (усі ПРРО платника, зокрема ПРРО в терміналі банку) → `Shifts {NumFiscal, From, To}` по місяцях → `Documents {NumFiscal, ShiftId}` → `ZRep {RegistrarNumFiscal, NumFiscal}` (XML ZREP: ZREPREALIZ/SUM − ZREPRETURN/SUM, TESTING відкидається); відкрита зміна — `LastShiftTotals`. Закриті зміни кешуються в таблиці `dps_zreps`; запит працює до ~20 с і повертає `done`, клієнт питає далі. Формат команд — за відкритими реалізаціями (max1gu/e-rro, leon-mbs/zstore); на живій ДПС ще не перевірено. Старі апаратні РРО в цьому API немає; безготівкові надходження без чека — у полі «Інший дохід без чека».

Ключ КЕП замінили або видалили (`server/kep.js`) — кеш `dps_zreps` старого й нового РНОКПП стирається; клієнт (`reports-view.jsx`) за зміною `uploadedAt` ключа скидає свої 10-хвилинні кеші Z-звітів і поданих декларацій — усе береться з ДПС заново новим ключем. У таблиці «Продажі за даними ДПС» стовпець «Інше» (лише якщо не нуль) — форми оплати Z-звіту, крім готівки й картки (переказ на рахунок тощо): разом − готівка − картка. Швидкість (2026-11-18): потік підпису тримає відкритий ключ до 2 хв після останньої дії (не читає JKS і пароль на кожну команду); prro-income — ПО ОДНОМУ запиту (ДПС не приймає паралельних запитів одним ключем: «Наразі триває обробка іншого запиту» — з паралельними 4 місяці губились, лог 2026-11-18), усі команди одного РНОКПП — однією чергою, на «зайнято» — до 6 повторів з паузою; ДПС зайнята й після повторів — done = false, пристрій питає ще раз; вікно декларації не формує декларацію, поки є непрочитані Z-звіти (показує, які); каса на сервері (server/fiscal/transport.js) теж повторює /doc і /cmd на «зайнято» (документ ДПС не обробила — повтор безпечний); списки змін минулих місяців (усі закриті) — у таблиці `dps_shift_months`, у ДПС більше не питаємо; /api/tax/filed — місяці по 8 одночасно, XML по 6, уже відомі (`known`) не качає. Заміна ключа стирає й `dps_shift_months`. Потік підпису (`server/fiscal/signer.js`): збій бібліотеки (NO_KEY / LIBRARY) → потік перезапускається (не частіше раз на хвилину) й операція повторюється один раз; JKS без перелічених ключів — запасне читання цілим контейнером і код бібліотеки в тексті помилки.

Перевірено на живій ДПС (15.11.2026): `Shifts` приймає лише проміжок «в межах одного місяця» за київським часом — інакше «Запит дозволяється в межах одного місяця». Тому From = 1-ше число 00:00:00, To = останній день 23:59:59, зміщення +02:00/+03:00 на кожну дату. У XML декларації стан (звітна / нова звітна / уточнююча) — це C_DOC_STAN 1/2/3, а C_DOC_TYPE — номер документа в періоді.
