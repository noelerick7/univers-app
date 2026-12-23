# 🌌 UNIVERS

<p align="center"><img src="www/logo.png" alt="Logo UNIVERS" width="220"></p>

App feed vètikal tankou TikTok : **pase dwèt ou monte/desann sou ekran an** pou w wè lòt pòs yo, plen ekran.

## Sa w ka fè
- **Poste videyo, foto, tèks** (bouton ＋ anba a)
- **Like ❤️, kòmantè 💬, pataje ↗️** sou chak pòs
- **Follow** moun ou renmen yo (bouton + sou foto yo, oswa nan Dekouvri/Pwofil)
- **Fè live** ak kamera oswa videyo galri ; moun gade ak imaj + son, yo ka komante
- **Pwofil** : foto, bio, abòne, moun w ap swiv, tout pòs ou yo
- **Dekouvri** moun epi chèche yo pa non
- Enskripsyon/koneksyon ak **kòd sou email**, kreyòl pa defaut
- Ekran an rete eveye pandan w sou app la

## Teknik
- Android Capacitor, appId `com.ricks.univers`, vèsyon 1.0.0
- Logo ofisyèl la (fichye RICKS te voye a) : `resources/icon.png` (icon app la, 1024×1024), `resources/splash.png` (ekran demaraj, 2732×2732), `www/logo.png` (512×512, parèt sou ekran koneksyon an ak nan header a)
- Sèvè : `~/workspace/univers-server` (Node + ws + sqlite)
- Siyati : kle release konsistan depi 1.0.0 (`signing/`, sekrè nan `SIGNING_SECRETS.txt` — **pa janm upload, pa janm montre valè yo** ; si w pèdi l, aktyalizasyon sou ansyen an fini)

## Etap piblikasyon (pa fèt ankò)
1. Kreye repo GitHub piblik `noelerick7/univers-app` + repo prive `noelerick7/univers-server`
2. Mete 4 sekrè siyati yo (`UNIVERS_KEYSTORE_B64`, `UNIVERS_KEYSTORE_PASSWORD`, `UNIVERS_KEY_ALIAS`, `UNIVERS_KEY_PASSWORD`) nan Actions secrets repo app la, apati `signing/SIGNING_SECRETS.txt`
3. Kreye sèvis Render gratis `univers-server` (build `npm install`, start `npm start`), mete env `BREVO_API_KEY` + `EMAIL_FROM` (menm kont Brevo NEVIATALK la ka sèvi)
4. Lanse workflow « Build UNIVERS APK », verifye release v1.0.0 `Univers.apk`
5. Enstale sou telefòn admin + yon telefòn itilizatè, teste : enskripsyon, pòs videyo/foto/tèks, swipe, like, kòmantè, follow, live imaj+son

## Limit onèt v1.0.0
- Medya yo sove an base64 nan baz la (maksimòm ~8 MB pa pòs) ; baz sqlite lokal la pa pèsistan sou Render gratis — anvan lansman piblik, pase sou Turso tankou NEVIATALK
- Live la se relè imaj JPEG + son PCM via sèvè a (menm modèl ak NEVIATALK 2.15), ~6 imaj/segonn, ti reta ~1 segonn
- Pa gen notifikasyon push ankò (bezwen Firebase), pa gen mesaj prive, pa gen algoritm rekòmandasyon (feed la kwonolojik)
- Aktyalizasyon : bouton nan Paramèt verifye vèsyon an epi louvri lyen APK la (pa otomatik anndan app la ankò)
