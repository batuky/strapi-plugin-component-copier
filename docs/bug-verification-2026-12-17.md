# Hata doğrulama raporu (17 Aralık 2026)

Kod incelemesinde bulunan 5 şüpheli sorun, gerçek Strapi projelerinde denendi.

## Sonuç

| # | Sorun | v4 | v5 | Önem |
|---|---|---|---|---|
| 1 | Author rolü kendi kaydını kopyalayamıyor, yapıştırınca ilişkiler düşüyor | **VAR** | **VAR** | Yüksek |
| 2 | Yapıştırılan ilişkide yanlış "Draft" rozeti | Yok | **VAR** | Orta |
| 3 | Salt okunur forma yapıştırılabiliyor | **VAR** | **VAR** | Orta |
| 4 | Yapıştırmadan önce şema farkı uyarısı ve uyumluluk rozeti yok | Yok | **VAR** | Düşük-orta |
| 5 | Geçersiz `mainFieldName`, `/resolve` isteğini hataya düşürüyor | **Kısmen** (500) | **Kısmen** (400) | Düşük |

## Ortam

| | v4 | v5 |
|---|---|---|
| Strapi | 4.26.2 | 5.67.0 |
| Eklenti | 1.1.0 | 2.1.0 |
| Node | 20.20.2 | 22.23.4 |
| Veritabanı | SQLite | SQLite |

- Eklenti, `4986848` commit'inin mevcut `dist` çıktısından `stage-release.mjs` ile paketlenip kuruldu.
- İçerik tipleri: `page` (dynamic zone ve tekli bileşen), `article` (Draft & Publish açık), `tag` ve `counter` (Draft & Publish kapalı).
- #1 ve #5 API ile, #1, #2, #3 ve #4 tarayıcıda (headless Edge) denendi.

## 1. Author rolü kendi kaydını kopyalayamıyor (v4: VAR, v5: VAR)

Strapi'nin varsayılan Author rolü, varsayılan "sadece oluşturan" (`admin::is-creator`) koşuluyla kullanıldı.

| İstek (Author kullanıcısı) | v4 | v5 |
|---|---|---|
| Kendi sayfasını Strapi'de açma | 200 | 200 |
| Kendi sayfasından kopyalama (`/copy`) | **403** | **403** |
| Kendi ilişkilerini çözme (`/resolve`) | 200, ama 3 ilişkinin **3'ü de düşüyor** | 200, ama 3 ilişkinin **3'ü de düşüyor** |
| Aynı ilişkileri admin ile çözme (kontrol) | 3'ü de geliyor | 3'ü de geliyor |

Arayüzde de kopyalama hatayla bitiyor. v5 mesajı: `You do not have permission to read this "api::page.page" entry.`

**Neden:** Koşul `createdBy` alanına bakıyor, ama eklenti bu alanı sorguya eklemiyor. Strapi kendi ekranında izin sorgusunun populate değerini koruyor.
- Kopyalama: `packages/strapi-v5/server/src/services/copier.ts:70`, `packages/strapi-v4/server/src/services/copier.ts` (`fetchSourceEntry`)
- Çözme: `packages/strapi-v5/server/src/services/resolve.ts:203`, `packages/strapi-v4/server/src/services/resolve.ts` (`findMany`)

**Öneri:** İzin koşullarının istediği alanları, hem kopyalama hem çözme sorgusunda eklentinin populate değeriyle birleştirmek. Bu alanlar yanıta sızmamalı. Aynı durum ilişkiye dayanan başka özel koşullarda da beklenir (denenmedi).

## 2. Yanlış "Draft" rozeti (v4: yok, v5: VAR)

| İlişki | Yapıştırınca (v5) | Kaydedip yenileyince (v5) |
|---|---|---|
| Yayınlanmış `article` | **Draft** | Published |
| `tag` (Draft & Publish kapalı) | **Draft** | Rozet yok |
| `counter` (Draft & Publish kapalı) | **Draft** | Rozet yok |

- Sorun yalnızca görüntüde. İlişki doğru kaydediliyor ve yenileyince rozet düzeliyor.
- v4 doğru çalışıyor: `article` Published, diğerleri rozetsiz.
- Ek bulgu: `/resolve` isteği `targetStatus: published` ile gidince, yalnızca taslağı olan ilişki `MISSING_RELATION_TARGET` uyarısıyla düşüyor.

**Neden:** v5'te taslak sürümün `publishedAt` değeri yayınlanmış kayıtlarda da `null`. `packages/strapi-v5/admin/src/utils/formStateMapper.ts:93` bunu "draft" sayıyor.

**Öneri:** Durumu sunucuda yayınlanmış sürüme bakarak hesaplamak, Draft & Publish kapalıysa rozet vermemek.

## 3. Salt okunur forma yapıştırma (v4: VAR, v5: VAR)

| Durum | Form alanları | Paste Latest | Sonuç |
|---|---|---|---|
| v5, Published sekmesi | Kilitli | **Açık** | Blok eklendi, "click Save when ready" dendi, ama Save kapalı |
| v5, yalnızca okuma yetkili rol | Kilitli | **Açık** | Blok eklendi |
| v4, yalnızca okuma yetkili rol | Kilitli | **Açık** | Blok eklendi, ekranda Save düğmesi yok |

Veri bozulmuyor, çünkü kaydedilemiyor. Kullanıcı yanıltılıyor ve yaptığı iş kayboluyor.

**Neden:** İki sürümdeki `useComponentCopier.ts` da formun kilitli olup olmadığına bakmıyor.

**Öneri:** Form kilitliyse yapıştırma düğmelerini kapatıp nedenini göstermek. Kopyalama açık kalmalı.

## 4. Yapıştırma öncesi şema farkı uyarısı (v4: yok, v5: VAR)

Biri silinmiş, biri tipi değişmiş iki alan içeren bir pano öğesiyle denendi.

| | v4 | v5 |
|---|---|---|
| Yapıştırmadan önce uyarı | Var: "2 incompatible fields will be skipped" | **Yok** |
| Geçmişte uyumluluk rozeti | Var (COMPATIBLE) | **Yok** |
| Yapıştırdıktan sonra uyarı | Var | Var |

Uyumsuz alanlar iki sürümde de güvenle atlanıyor. README bu uyarıyı ve rozetleri v5 için de vaat ediyor.

**Öneri:** v4'teki `driftPreview` ve `historyCompatibility` mantığını v5 `PasteModal.tsx` içine taşımak.

## 5. Geçersiz `mainFieldName` (v4: kısmen, v5: kısmen)

| `/resolve` isteği | v4 | v5 |
|---|---|---|
| Geçersiz alan adı, `componentUid` var | 200 | 200 |
| Geçersiz alan adı, `componentUid` yok, hedefte metin alanı var | 200 | 200 |
| Geçersiz alan adı, `componentUid` yok, hedefte metin alanı **yok** | **500** | **400** (`Invalid key removedField`) |

Arayüz `componentUid` değerini gönderdiği için normal kullanımda bu hata **tetiklenmedi**. Yalnızca elle hazırlanmış bir istekle oluştu. İlk tahmindeki "bozuk JSON yapıştırınca 500" senaryosu doğrulanmadı.

**Öneri:** `packages/core/src/reference-resolution.ts:139-143` içinde istemciden gelen `mainFieldName` değerini her zaman sunucununkiyle değiştirmek, yoksa silmek.

## Düzeltme sırası

1. **#1:** Author rolü eklentiyi hiç kullanamıyor.
2. **#3:** Küçük iş, iki sürümü de etkiliyor.
3. **#2**
4. **#4**
5. **#5:** Küçük sağlamlaştırma.

## Tekrar denemek için

Deneme ortamı repo dışında: `D:\madde22\component-copier-lab`.

- Projeler: `v4` (port 1447), `v5` (port 1557). İlgili Node sürümüyle `npm start` ile açılır.
- Testler: `node probe.mjs v4|v5` (API), `node ui.mjs v4|v5` ve `node ui2run.mjs v4|v5` (tarayıcı). Tarayıcı testlerinden önce `KEY=strapi-plugin-component-copier:history:v1` ortam değişkeni verilmeli.
- Çıktılar: `out-*.txt`, `ui-*.txt`, `ui2-*.txt`. Ekran görüntüleri: `shots/`.

## Düzeltme sonrası doğrulama (v4 `1.1.1` / v5 `2.1.1`)

Tarih: 17 Aralık 2026. Paketler `stage-release` ile hazırlandı, `npm pack` ile paketlendi ve lab projelerine kuruldu (Strapi 4.26.2 / Node 20.20.2 ve Strapi 5.67.0 / Node 22.23.4).

| Kontrol | v4 | v5 |
|---|---|---|
| Author kendi kaydından kopyalıyor (#30) | Geçti | Geçti |
| Author başkasının kaydından kopyalayamıyor, içerik dönmüyor (#30) | Geçti (403) | Geçti (404) |
| Pano öğesinde `createdBy` yok (#30) | Geçti | Geçti |
| Author kendi kaydına yapıştırıp kaydediyor, 3 ilişki de korunuyor (#31) | Geçti | Geçti |
| Published sekmesinde yapıştırma kapalı, nedeni yazıyor (#32) | Yok | Geçti |
| Salt okunur rolde yapıştırma kapalı, nedeni yazıyor (#32) | Geçti | Geçti |
| Yalnızca oluşturabilen rol: mevcut kayıtta kapalı, yeni kayıtta açık (#32) | Geçti | Geçti |
| Salt okunur formda kopyalama ve pano geçmişi açık (#32) | Geçti | Geçti |
| İlişki rozeti yapıştırınca ve kaydedip yenileyince aynı: Draft, Published (#33) | Geçti | Geçti |
| İlişki rozeti: Modified (#33) | Yok | Geçti |
| Draft & Publish kapalı hedefte rozet yok (#33) | Geçti | Geçti |
| Yapıştırmadan önce şema farkı uyarısı ve uyumluluk rozeti (#34) | Geçti | Geçti |
| Bilinmeyen Main Field ile hazırlanmış istek (#35) | 200 | 200 |

**Bilinen sınır (v4):** Strapi v4 düzenleme ekranında koşullu `update` iznini açık kayda göre değerlendirmiyor ve Kaydet'i açık bırakıyor. Yapıştırma da buna uyuyor; istek kaydederken reddediliyor.

**Canlı denenmeyenler:** tekil tipler (single type), çok dilli içerik (Locale Resolution) ve `createdBy` dışındaki izin koşulları yalnızca otomatik testlerle doğrulandı.

Tekrar denemek için: `node probe.mjs v4|v5`, `node ui.mjs v4|v5`, `node verify.mjs v4|v5`. Çıktılar: `final-*.txt`, ekran görüntüleri: `shots/final-*.png`. Strapi art arda girişleri sınırladığı için (429) çalıştırmalar arasında birkaç dakika bekleyin.
