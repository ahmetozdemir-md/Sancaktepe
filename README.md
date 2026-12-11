# Çalışma Listesi Portalı

Admin ve asistan hekim panelleri olan, haftalık çalışma planı ve aylık nöbet yönetimi için geliştirilmiş web uygulaması.

## Geliştirme

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Toplu Veri Girişi

Admin panelindeki **Toplu Veri Girişi**, önceki beş metin girişinin ortak ekranıdır.
Bu sekmenin altındaki **Kayıt Yönetimi** bölümünde asistan nöbeti, uzman günlük çalışma,
nöbetçi uzman ve rotasyoner kayıtları hafta/ay bazında silinir; asistan çıkarma ve alan kapatma
kontrolleri de buradadır. Günlük manuel atama temizliği mevcut Değiştir/Kaydet/İptal akışını
korur. Ayrı bir Uzman ve Rotasyoner sekmesi bulunmaz. Nöbet ve Planlama sekmeleri günlük
düzenleme için kullanılmaya devam eder.
ChatGPT çıktısı `TÜR | YYYY-AA-GG | Kişi | Alan / durum` biçiminde hazırlanır;
`ROTASYONER` satırları yalnız ilk üç sütunu içerir. Tek metinde farklı türler ve tarihler bulunabilir.
Ekrandaki proje talimatları kopyalanabilir; güncel asistan ve alan referansı ayrıca kopyalanır.
Talimatların kaynak dosyası `src/bulk-import-instructions.txt` dosyasıdır. Güncel talimatlar
beş tür için görsel/başlık okuma, kısaltma, örnek çıktı ve belirsizlik kurallarını içerir.
ChatGPT projesindeki eski talimat metni yeni metinle değiştirilmelidir.

Uzman çalışmada `Sancaktepe Ameliyathane 7 + Sancaktepe Ameliyathane 8` veya
`Sancaktepe Ameliyathane 7 + 8` gibi birleşik alanlar önizlemede ayrı kayıtlara açılır.
Kaynak satır numarası korunur, tekrarlar tekilleştirilir. Eşleştirme yalnız o tarihte aktif
alanlarda yapılır; belirsiz/eksik alan tüm aktarımı durdurur. Oda numarası veya hastane
alt metin benzerliğiyle başka alana eşleştirilmez.

Önizleme tüm satırları ve mevcut kayıtlara etkisini gösterir. Hatalı satır varsa hiçbir kayıt
uygulanmaz. Asistan nöbeti, uzman çalışma ve rotasyoner kayıtları birleştirilir;
izin/rotasyon kişinin günlük atamasının yerine geçer; uzman nöbeti yalnız belirtilen günlerin
tam listesini değiştirir. Açık planlama/alan taslakları toplu kaydı engeller.
Bulut yapılandırılmışsa kayıt doğrulanmadan uygulama verisi değiştirilmez; bağlantı sorunu
olursa yapıştırılan metin korunur. Bulut yapılandırılmamış yerel ortamda kayıt yalnız cihazda tutulur.

Aktarım kuralları için testler (Node.js 22.18+):

```bash
node --test tests/bulkImport.test.mjs tests/workLocationMatching.test.mjs
```

## Supabase

Yeni kurulumda `supabase/001_portal_state.sql` ile başlayan numaralı SQL geçişlerini sırayla uygula.
Otomatik/manüel yedek geçmişi `002_portal_state_history.sql` ile kurulur. Güncel kişisel giriş,
yetki ve onay akışı için aşağıdaki **Güncel dağıtım sırası** bölümündeki 016–023 geçişleri de gereklidir.

## Rehberler

Uzman/asistan panelinin dördüncü sekmesinde yayınlanan içerikler 20–30 başlığı
rahatça taramaya uygun kompakt bir liste halinde görünür. Alt konulu rehberler açılıp
kapanır; okuyucu örneğin Antibiyotikler → Vankomisin seçerek doğrudan ilgili içeriğe geçer.
Tüm rehberler veya cihazda tutulan yıldızlılar görüntülenebilir. Arama, kategori
alanları ve başlık sayaçları gösterilmez; admin içerik formunda da kategori istenmez. Sabitlenen rehberler üstte; başlıklar Türkçe alfabetik sırada gösterilir.
Tür seçimi yoktur; eski duyuru kayıtları veri kaybetmeden rehber olarak okunur ve sonraki
kayıtta `reference` türüyle saklanır.

Admin panelindeki aynı adlı sekmede metin, düzenlenebilir tablo, PNG/JPG/WebP ve PDF
bölümleri eklenir. İsteğe bağlı alt konular ayrı seçilerek düzenlenir ve içerikleriyle birlikte
yeniden sıralanabilir. Mevcut içerikler otomatik olarak genel içerik bölümünde açılır.
Excel/Sheets'ten başlık satırı dahil tablo yapıştırılabilir. Başlık ve veri satırlarına hazır
veya özel HEX renkleri uygulanır; yazı rengi kontrasta göre seçilir. Hizalama, sıkı/rahat
satır aralığı, satır taşıma ve çoğaltma desteklenir; renkler satırla birlikte taşınır. Bölüm sırası,
önizleme, taslak/yayınlama ve arşivden taslağa geri alma desteklenir. Dosya sınırı 1 MB'dır (1.048.576 bayt);
görseller özgün çözünürlükte saklanır ve büyütülebilir. Klinik içerik otomatik oluşturulmaz.

Metin bloklarında seçili yazıya kalın/normal, italik, altı/üstü çizili, yazı ve vurgu rengi,
bağlantı, başlık, liste, alıntı ve hizalama uygulanabilir. Biçim temizleme ve geri al/yinele
araçları bulunur. Tablo hücresine tıklayınca aynı yazı araçları etkinleşir; satırın zemin rengi
ve tablonun aralık/hizalama ayarları ayrı “Tablo görünümü” bölümündedir. Hücreye özel yazı
rengi seçilmezse zemin kontrastına göre otomatik renk kullanılır. Hücre biçimleri satırla
birlikte taşınır/çoğaltılır; sütun silme sırasında eşleşmeleri korunur.

Biçimler mevcut JSON içinde isteğe bağlı, izin verilen düğümlerle sınırlı belgeler olarak
saklanır; HTML çalıştırılmaz. Eski düz metinler değişmeden okunur. Biçimli belgenin metni
kaydedilmiş düz metinle uyuşmuyorsa düz metin gösterilir. Ağır yazı editörü yalnız yetkili kullanıcı
bir rehberi düzenlemeye başladığında yüklenir.

Güvenli admin kurulumundan sonra `supabase/009_portal_library.sql` uygulanır. İçerikler
`portal_library_items` tablosunda, dosyalar özel `portal-library` deposunda saklanır;
çalışma listesi ve onun yedeklerinden bağımsızdır. Alt konu başlıkları ve tablo biçimleri
mevcut `blocks` JSON alanında saklanır. Güncel 017 geçişinden sonra yazma ve dosya erişimi
kişisel yetkilerle veya yetkili Supabase admin oturumuyla denetlenir. Yeni dosyalar rehber
kimliğinin altında saklanır; eski dosya yolları okunmaya devam eder. Okuyucular yalnız
yayınlanmış içeriklere erişir. Yeni dosyalar için imzalı bağlantı süresi 10 dakikadır;
eski dosya yolundaki bağlantılar bir saate kadar geçerli olabilir. Yayından kaldırınca yeni bağlantı üretilemez; daha önce
üretilen bağlantılar süreleri dolana kadar geçerli olabilir. Eski dosyalar geri alma ve
eşzamanlı düzenlemelerde veri kaybını önlemek için otomatik silinmez.

Supabase tanımlanmayan geliştirme ortamında içerikler ve dosyalar IndexedDB'de tutulur;
bu durum ekranda belirtilir. Aynı içeriğin başka oturumdan değiştirilmesi, eski sürümün
üzerine yazılmasını engeller. `tests/library.test.mjs` alan kurallarını;
`tests/library-db.sql` gerçek veritabanında RLS, dosya erişimi ve sürüm kontrolünü test eder.
SQL testi sentetik verileri tek işlemde kullanır, sonunda `ROLLBACK` yapar.

## Güvenli Admin Modu

Anon key tarayıcıda göründüğü için üretimde yazma yetkisini anon kullanıcıdan almak gerekir.
Bunun için sırasıyla:

1. Supabase Dashboard > Authentication > Users ekranından admin kullanıcı oluştur.
2. `supabase/003_auth_harden_portal_state.sql` dosyasını Supabase SQL Editor'de çalıştır.
3. Aynı dosyanın en altındaki `insert into public.portal_admins...` örneğini kendi admin e-postanla çalıştır.
4. Local ve Vercel ortam değişkenlerine `VITE_REQUIRE_SUPABASE_ADMIN_AUTH=true` ekle.
5. Redeploy sonrası admin girişi yerel admin şifresine ek olarak Supabase admin e-posta/şifresi ister.

Bu temel kurulum, Supabase admin kimliğini doğrular. 016 geçişinden sonra kişisel hesabına
yetki verilmiş asistanlar da yalnız izin verilen alanları yönetir; tüm yetkililer admin
işlemlerini yapabilir. Yetki sınırları tarayıcıda ve sunucuda ayrı ayrı kontrol edilir.

## Oda ve birimlerin günlük özellikleri

Admin/tüm yetkililer **Alanlar → Günlük özellik ata** ile pazartesi–cuma kutucuklarından
bir veya birden fazla gün seçip aynı özelliği tek kayıtta atar. Ayar her hafta aynı gün
tekrarlanır; örneğin pazartesi “Acil odası”, salı “KVC odası”. Boş metin kaydetmek yalnız
seçilen günlerin özelliğini kaldırır. Farklı özellikli günler birlikte seçildiğinde yeni metin
girilmeden veya **Metni temizle** seçilmeden kayıt yapılmaz. Odanın adı,
asistanları ve diğer günlerin özellikleri korunur. Günlük planlama ve günlük haritada oda
adının yanında italik görünür; haftalık çıktı/PDF'de her günün kendi hücresinde gösterilir.
Özellik, o gün personel ataması olmasa da çıktıda yer alır. `locations[].weekdayFeatures`
mevcut güvenli kayıt akışında saklanır; ek veritabanı geçişi gerekmez.

## Asistan düzenleme

Asistan kartındaki **Düzenle** düğmesi ad-soyad ve kıdem alanlarını tek pencerede açar.
Değişiklikler birlikte kaydedilir; isim değişikliğinde ortak kişi kimliği ve geçmiş atamalar
korunur. Seçili kıdem numarası boş gruplar olsa bile yeniden numaralandırılmaz; diğer
asistanların kıdemleri değişmez. Aynı penceredeki **Asistanı sil** seçeneği, karttaki çarpı
ve Toplu Veri Girişi ile aynı isimli silme onayını açar. Vazgeçmek kayıtları değiştirmez.

## Kişisel asistan girişi ve yetkiler

Asistan girişinde isim seçilir ve kişiye ait **4 haneli şifre** girilir. Mevcut ve yeni
asistanların ilk şifreleri rastgele oluşturulur; geçerli geçici şifreler birbirinden farklıdır.
Geçici şifrenin **süre sınırı yoktur**; kişi değiştirene veya yönetici yeniden sıfırlayana kadar
geçerlidir. İlk girişte yeni dört haneli şifre belirlemek zorunludur.
Şifre değiştirilmeden liste, rehber düzenleme veya yönetim işlemleri açılamaz. Normal kişisel
oturum **30 gün** sürer. **Şifreler → Asistan Şifresi Sıfırla**, yeni geçici şifre üretir ve
kişinin açık oturumlarını iptal eder. Geçici şifre yalnız oluşturma/sıfırlama sonucunda
gösterilir ve dosya olarak indirilebilir; veritabanında PIN ve oturum anahtarlarının hash'leri tutulur.
PIN doğrulaması bcrypt (maliyet 12) kullanır. 019, geçici PIN benzersizliğini yalnız veritabanı
sahibinin erişebildiği sunucu anahtarlı HMAC eşlemesiyle hızlandırır; kalıcı PIN'e geçildiğinde
bu eşleme silinir. Toplu hesap oluşturma üçer kişilik isteklerle devam eder. Sonraki istek
başarısız olursa önceden alınan geçici şifreler korunur ve eksik hesaplar yeniden tamamlanabilir.

**Yetkilendirme** ekranında birden fazla asistana bağımsız yetkiler verilebilir:

- **Rehberler:** Tüm rehberlerde ekleme/düzeltme/kaldırma önerisi gönderir; yayın için yönetici onayı gerekir.
- **Günlük liste:** İlgili günlük planlama alanının tamamını doğrudan yönetir.
- **Nöbet listesi:** Tüm asistanların nöbetlerini ve çevrimiçi nöbet planlayıcıyı doğrudan yönetir;
  nöbet değişikliği taleplerini onaylama yetkisi vermez.
- **Tüm yetkiler:** Admin işlemlerini, yetkilendirmeyi, şifre sıfırlamayı ve taleplerin onayını yapar.

Ortak giriş yalnız uzmanların okuma erişimi içindir; asistan kimliği veya yönetim yetkisi sağlamaz.
`005_assistant_access_password.sql` ve `006_assistant_access_until_password_change.sql`
tarihsel kurulum adımlarıdır. 016 eski ortak oturumları iptal eder ve asistanları kişisel girişe geçirir.
Giriş denemeleri hesap, IP ve toplam istek düzeyinde sunucuda sınırlandırılır; tarayıcı
verilerini silmek bu sınırları sıfırlamaz. Hesabın arşivlenmesi veya şifre sıfırlama mevcut erişimi keser.

## Kişisel bildirimler

**Bildirim Gönder** yalnız admin ve **Tüm yetkiler** sahibi kişilere açıktır. Birden fazla
kıdem ve/veya bireysel asistan seçimi birleştirilir; aynı kişi mesajı bir kez alır. Alıcılar
gönderim anında sabitlenir. Metin düz yazı olarak gösterilir; HTML çalıştırılmaz. Gönderim
tekrar denendiğinde aynı istek kimliği ikinci bir mesaj oluşturmaz.

Bildirim düğmesi mesajlar, nöbet değişiklikleri ve rehber taleplerinin geçmişini ayrı bir
sayfada açar. Okunmayanlar ayrıca etiketlenir ve farklı renkte görünür. **Okudum**, o
bildirimin açılışta tekrar gösterilmesini durdurur. **Daha sonra tekrar göster**, bildirimi
okunmamış bırakır ve sonraki uygulama açılışında yeniden gösterir. Bu tercihler hesaba
kaydedilir; bir talebi okumak onu onaylamaz. Talebin durumu değişirse yeni sonucu tekrar
okunmamış olur. Gönderilen mesajlar ve toplam okunma sayıları yönetim bölümünde görülebilir.

## Güncel dağıtım sırası

Ön koşul: 001–015 geçişleri ve güvenli Supabase admin kurulumu tamamlanmış olmalıdır.
Veritabanı ve Edge Function güncellemeleri web istemcisinden önce dağıtılır:

1. `016_personal_accounts.sql` → `017_library_revisions.sql` → `018_duty_swaps.sql` →
   `019_temporary_pin_lookup.sql` → `020_daily_eligibility.sql` → `021_nonexpiring_temporary_pins.sql` →
   `022_notifications.sql` → `023_duty_swap_rosters.sql` sırasıyla uygulanır. 019 öncesinde oluşturulmuş geçici PIN'ler
   varsa, veritabanı sahibi özel başlangıç dosyasındaki değerleri mevcut bcrypt hash'leriyle
   doğrulayıp yalnız `temporary_pin_fingerprint` alanını geriye doldurur; PIN'ler değiştirilmez.
   Tamamlanana kadar eski kayıtlar için güvenli bcrypt karşılaştırması kullanılır ancak çok
   sayıda eski geçici hesap API zaman aşımına neden olabilir. Başlangıç dosyası ve anahtar
   kaynak koduna, istemciye veya loglara konmaz.
2. `personal-access` ve `library-assets` Edge Function'ları, `supabase/config.toml` içindeki
   `verify_jwt=false` ayarıyla dağıtılır. Bu işlevler kişisel oturumu veya admin yetkisini kendileri doğrular.
3. İzin verilen uygulama adresleri `PERSONAL_ACCESS_ORIGINS` ve `LIBRARY_CONTRIBUTION_ORIGINS`
   ile yapılandırılır. Supabase service key yalnız Edge ortamında kalır; `VITE_` değişkenlerine konmaz.
4. Web istemcisi dağıtılır. Admin **Yetkilendirme → Eksik hesapları tamamla** ile ilk kişisel
   hesapları oluşturur, verilen şifre dosyasını indirir ve kişilere iletir. Mevcut kişisel şifreler değişmez;
   sonradan eklenen asistanlar için hesap ve geçici şifre otomatik hazırlanır.

Eski `library-contributions` giriş akışı 017 ile kapatılır; ayrı rehber şifresi oluşturulmaz.
SQL regresyonları `tests/personal-accounts-db.sql`, `tests/library-revisions-db.sql`,
`tests/duty-swaps-db.sql`, `tests/temporary-pin-lookup-db.sql`, `tests/daily-eligibility-db.sql`
`tests/nonexpiring-temporary-pins-db.sql` ve `tests/notifications-db.sql` dosyalarındadır.
Sentetik kayıtlarla çalışır ve sonunda `ROLLBACK` yaparlar. İstemcinin kısmi başarısızlıkta
şifreleri koruması `tests/provisionBatches.test.mjs` ile sınanır.

Asistan Havuzu'ndaki **Günlük listeye dahil değil** seçeneği nöbet katılımından bağımsızdır.
İşaretlenen asistan yeni günlük atama, oda asistanlığı, dağıtım havuzu ve toplu izin/rotasyon
girişlerinde seçilemez; mevcut atamalar korunur. 020 bu kuralı veritabanında da uygular ve
eski bir açık pencerenin seçeneği yanlışlıkla silmesini önler. Boş üst kıdemler kaldırılır;
aktif asistanların kıdemleri 1'den başlar, aradaki kıdem farkları korunur. 020 mevcut kayıtları
aynı şekilde düzeltmeden önce geçmiş yedeği alır.

## Veri Güvenliği Notu

Admin panelindeki **Yedekler** modülü, mevcut online verinin elle yedeğini alıp gerektiğinde geri yüklemek için eklendi.
Güvenli admin modu açılmadan önceki anon-key yapılandırması pratik prototip ve hızlı kullanım içindir.

## Çevrimiçi nöbet planlayıcı

Admin, tüm yetkili veya nöbet listesi yetkili asistan, **Nöbet listesi yap** düğmesinden veya `/?module=nobet` bağlantısından tam planlayıcıyı açar. `supabase/008_duty_planner.sql`, güvenli admin kurulumu ve önceki portal yedek tablosundan sonra uygulanır. Mevcut yerel JSON yedeği ilk kurulumda `duty_planner_state` içine bir kez aktarılır; boş veya örnek veriyle otomatik değiştirilmez.

Taslaklar ve otomatik yedekler yalnız nöbet yönetimi yetkisi olanlarca okunabilir. Taslak kaydetmek asistanların gördüğü listeyi değiştirmez. **Yayınla**, kaydedilmiş seçili ayı önizleme ve onaydan sonra tek veritabanı işlemiyle portalın nöbet listesine aktarır. Diğer aylar, uzman listeleri, izinler ve kullanıcı eşleşmeleri korunur; yeni nöbetin ertesi günündeki normal çalışma ataması önizlemede gösterilerek kaldırılır. İsim eşleşmesi, ardışık nöbetler ve iki kaydın sürümü yeniden doğrulanır. Çakışma durumunda işlem durur.

Yerel programın eski kopyası bağımsız kalır; çevrimiçi çalışmaya geçtikten sonra güncel taslak için portal kullanılmalıdır. Tam JSON yedeği planlayıcının **Veri ve yedek** bölümünden indirilebilir.

Çevrimiçi sürüm, ortak `assistantRegistry` kimlikleriyle isimleri ve aylık nöbet katılımını Asistan uygulamasından alır. İlk eşleştirme mevcut 58 aktif kişiyi korur; yeni kişiler admin ay bazında **Nöbete dahil** seçeneğini açana kadar dışarıda kalır. İsim değişikliği ortak kimliği, geçmiş nöbetleri ve hedefleri korur. Kaynaktan ayrılan kişiler silinmez; eski nöbetleri korunur ve çözümlenmemiş atamalar yayın öncesinde uyarılır.

Aylık rotasyonların kaynağı yalnız `locationOwnersByMonth[ay]` ve `postDutyPoolByMonth[ay]` kayıtlarıdır; günlük çalışma listesi veya önceki ay varsayılmaz. Nöbet ertesi hastanesizdir. Bağlantının başlangıç ayından sonraki eski aylarda yapılan düzeltmeler de otomatik alınır. Açılışta, kayıtta, yayın öncesinde ve açık/boşta ekranda 30 saniyede bir kontrol edilir; küçük son eşleşme/hata göstergesi ve yeniden deneme düğmesi vardır.

Kıdem sırası `groups[].rankHistory` ile değişir; sabit grup kimliği, manuel hedefler ve ▲■●/Ç işaretleri başka gruba taşınmaz. Tutarsız kişi/grup sıraları tahmin edilmeden uyarılır. Gerçek rotasyon veya katılım değişikliği, etkilediği tamamlanmış ayı yeniden taslağa çevirir. JSON nesnelerinin anahtar sırası değişiklik sayılmaz; kaynak güncellemesinden doğan sürümler yalnız kendi başarılı CAS kayıt zinciri üzerinden izlenir, gerçek başka bir kullanıcı kaydı varsa çakışma koruması devam eder.

`010_secure_portal_reads.sql`, yayınlanan listelerin doğrudan anonim okunmasını kapatır. Güncel `read_portal_state` / `read_portal_revision` RPC'leri Supabase admin oturumu, şifresi değiştirilmiş kişisel oturum veya geçerli uzman okuma oturumu ister. Açık listeler odak/30 saniye yenilemesiyle güncellenir; taslak düzenlemeler ve yeniden giriş sırasındaki kaydedilmemiş yönetim değişiklikleri korunur.

`011_shared_assistant_identity.sql`, eski istemci kayıtlarında ortak kimliğin kaybolmasını önler. `012_duty_publication_recovery.sql`, yayın nedeniyle kaldırılan çalışma atamalarını özel kayıtla izler. Sonraki yayında nöbet kaldırılmışsa, hâlâ güvenli olan eski yerler varsayılan olarak seçilmemiş öneriler halinde sunulur. Sonradan elle düzenlenen gün, izin, oda geçerliliği veya yeni nöbet çakışması varsa geri dönüş önerilmez. İzleme başlamadan önce kaldırılmış atamalar tahmin edilmez.

Doğrulama: `npm run build`, `npm run lint`, `node --test tests/*.test.*`. `tests/duty-planner-db.sql`, kurulu veritabanında sentetik verilerle gerçek RLS/RPC kontrollerini bir işlem içinde çalıştırır ve sonunda her değişikliği `ROLLBACK` ile geri alır.

### Rehber değişiklikleri ve onay

Rehber yetkili asistan, kendi kişisel oturumundan **Rehber Yönetimi** bölümünü açar.
Yeni içerik, mevcut rehberde değişiklik veya kaldırma isteği ayrı bir inceleme kaydı olarak
saklanır; mevcut yayın yönetici onayına kadar değişmez. Admin veya tüm yetkili kullanıcı,
**Rehberler → Onay bekleyenler** bölümünde önceki ve önerilen içeriği karşılaştırır,
düzenleyerek onaylar veya açıklama ile reddeder. Admin/tüm yetkilinin kendi içerik kaydı
doğrudan uygulanır. Başka bir kayıttan sonra eski sürümü onaylamak engellenir.

`013_library_contributions.sql` önceki ortak rehber şifresi akışının tarihsel geçişidir.
`017_library_revisions.sql` bu girişi kapatır, eski bekleyen gönderileri inceleme kuyruğuna
aktarır ve değişiklikleri doğrulanmış kişi kimliğiyle kaydeder. Ayrı rehber giriş düğmesi veya
rehber katkı şifresi artık kullanılmaz.

Metin ve tablolar izin verilen JSON alanlarıyla sınırlandırılır; HTML veya betik çalıştırılmaz.
Yeni görseller sunucuda çözülüp yalnız piksel verisinden yeniden üretilir; PDF içe aktarımı
sayfa görsellerine dönüştürülür. Dosya, istek boyutu ve saatlik gönderim/yükleme kotaları
sunucuda uygulanır. Onaylanmamış içerik ve dosyalar okuyucuya kapalıdır; bu kontroller
klinik doğruluk incelemesinin veya antivirüs taramasının yerini tutmaz.

### Nöbet değişikliği ve bildirimler

Admin ve tüm yetkililer, talebin altında ilgili günlerin yayımlanmış nöbet ekiplerini hastanelere göre görür. Asistan kıdemleri ve nöbetçi uzmanlar da gösterilir. Bekleyen taleplerde değişecek iki yer mevcut kişi → onay sonrası kişi olarak işaretlenir; kimlik/tarih/hastane eşleşmiyorsa değişiklik tahmin edilmez. Aynı gün tek kez gösterilir. Onay önizlemesi güncel ekip bilgisini kendi revizyonuyla birlikte yeniden alır.

Asistan **Nöbet Değişikliği** sekmesinde kendi yayımlanmış nöbet tarihini, karşı tarafı ve
o kişinin nöbet tarihini seçer. Bugün ve sonraki tarihler Türkiye saatine göre sunulur.
Karşı taraf kabul ettikten sonra talep yönetici onayına geçer. Farklı kıdem ve hastaneler
arasında değişiklik mümkündür; gönderen bekleyen talebi iptal edebilir, karşı taraf reddedebilir.

Yalnız admin veya tüm yetkili kişi son onayı verir. Önizleme iki nöbeti, günlük çalışma
planındaki nöbet ertesi görev kaldırmalarını ve uyarıları gösterir. Açık onaydan sonra
`portal_state` içindeki nöbet listesi ile `duty_planner_state` aynı veritabanı işleminde güncellenir.
Ardışık/çift nöbet, değişmiş görev veya eski önizleme sürümü uygulanmaz; aynı görevleri
kullanan diğer bekleyen talepler çakışmış olarak işaretlenir. Normal oda görevleri dışındaki
izin ve diğer kayıtlar korunur; eski nöbet ertesi nedeniyle boşalan güne otomatik oda atanmaz.
Yedek ve işlem geçmişi tutulur.

Sağ üstteki **Bildirimler**, asistana gelen kabul isteğini; admin/tüm yetkiliye bekleyen
nöbet ve rehber onaylarını gösterir. Girişte işlem bekleyenler açılır; bildirime tıklamak
ilgili talebe götürür. Kabul, onay, ret ve iptal durumları talep listesinde izlenir.

### Bağlantı rehberleri ve 1 MB dosya sınırı

`014_library_links_and_upload_limit.sql` sonrasında editörde **İçerik / Bağlantı** seçilir.
Bağlantı türünde başlık ve HTTP(S) adresi yeterlidir; okuyucu listedeki başlığa bastığında adres
`noopener noreferrer` ile doğrudan yeni sekmede açılır. Admin önce hedef adresi inceleyebilir;
asistanın gönderdiği bağlantı da onay bekler. Drive erişim izinleri bağlantının sahibi tarafından ayarlanır.
Kaynak bağlantıları mevcut içerik rehberlerini yönlendirme rehberine dönüştürmez.

1 MB sınırı hem seçilen özgün dosyada hem dönüştürülen/yüklenen dosyada uygulanır; sunucu ve özel
Storage bucket da 1.048.576 bayt üzerini reddeder. Önceden yüklenmiş dosyalar silinmez.
014 tarihsel dosya sınırı geçişidir; güncel dağıtım için 016–023 ve `library-assets`
Edge Function sırası yukarıdaki **Güncel dağıtım sırası** bölümünde açıklanmıştır.
`tests/libraryLinks.test.mjs` URL ve boyut sınırlarını; `tests/library-links-db.sql` onayı ve
sunucu sınırlarını geri alınan işlemlerle doğrular.

### Giriş sonrası liste yükleme

Liste ve sürüm okumaları oturum kilidini bekleme süresi dahil 15 saniyede zaman aşımına uğrar;
istek iptal edilir ve yeniden deneme kullanılabilir. Admin yetki sorgusu auth olayının dışına
ertelenir; eski oturuma ait sonuçlar uygulanmaz. `?module=nobet` ilk listeyi yüklemeyi
engellemez; açık planlayıcının mevcut düzenlemelerini koruyan arka plan okuma kuralı sürer.
`tests/portal-read-timeout.test.js` ve `tests/portal-refresh-guard.test.js` bu sınırları doğrular.
