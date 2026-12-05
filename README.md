# Ivana Međeši – aplikacija za porudžbine

PWA za poručivanje fotografija i novogodišnjih paketa, sa admin panelom.
Server je **Cloudflare Worker** (porudžbine u **D1**, fotografije u privatnom **R2**).
Aplikacija i admin mogu da se otvaraju **sa GitHub Pages** ili **direktno sa Worker adrese** – oba načina rade.

## Struktura

| Putanja | Šta je |
|---|---|
| `public/index.html`, `public/app.js`, `public/dc-lite.js` | Aplikacija za kupce (dizajn nepromenjen) |
| `public/upload.js` | Slanje porudžbine i fotografija (original, u delovima od 8 MB, 3 istovremeno, nastavak posle prekida) |
| `public/config.js` | **Adresa Worker-a** (`API_BASE`) – koristi se kad je stranica na GitHub Pages |
| `public/admin.html` | Admin panel (`/admin` na Worker-u ili `admin.html` na GitHub Pages) |
| `public/sw.js`, `manifest.webmanifest`, ikonice, slike | PWA |
| `src/worker.js` | Worker: javni API, admin API, CORS, statički fajlovi |
| `src/catalog.js` | Cenovnik na serveru (cene u porudžbini računa server) |
| `schema.sql` | Tabele u D1 (samo `CREATE … IF NOT EXISTS` – ništa ne briše) |
| `wrangler.toml` | Podešavanja Worker-a (D1 `DB`, R2 `PHOTOS`, `ALLOWED_ORIGINS`) |
| `.github/workflows/pages.yml` | Objavljuje folder `public/` na GitHub Pages |

## Podešavanje (jednom)

### Cloudflare
1. **R2**: bucket `ivanamedjesi-photos` (javni pristup isključen).
2. **D1**: baza `orders` – ID je već upisan u `wrangler.toml`. Tabele: D1 → `orders` → *Console* → nalepite `schema.sql` → *Execute*. Bezbedno je pokrenuti ponovo; postojeći podaci ostaju.
3. **Worker** (Workers & Pages → `ivanamedjesi`):
   - Settings → *Variables and Secrets* → tip **Secret**: `ADMIN_PASSWORD` i `SESSION_SECRET` (nasumičan tekst, najmanje 32 znaka).
   - `ALLOWED_ORIGINS` dolazi iz `wrangler.toml` (`https://vujovicsk-dev.github.io`). Ako koristite i drugi domen, dodajte ga, odvojen zarezom.
   - Settings → *Bindings*: moraju postojati `DB`, `PHOTOS`, `ASSETS`.
   - Objava: ako je Worker povezan sa ovim GitHub repozitorijumom (Settings → *Build*), svaki push objavi novu verziju. Inače: `npm install` pa `npx wrangler deploy`.

### GitHub Pages
1. Settings → Pages → *Build and deployment* → **Source: GitHub Actions**.
2. Posle push-a, akcija „GitHub Pages“ objavi `public/` na `https://vujovicsk-dev.github.io/ivanamedjesi/`.
3. Admin na GitHub Pages: `https://vujovicsk-dev.github.io/ivanamedjesi/admin.html`.
4. Ako se adresa Worker-a promeni, izmenite `API_BASE` u `public/config.js`.

## Kako radi

- **Porudžbina**: aplikacija šalje izbor (proizvodi, opcije, spisak fotografija); Worker računa cene iz `src/catalog.js`, upisuje porudžbinu (status „Slanje u toku“) i vraća dozvolu za slanje.
- **Fotografije**: šalju se u originalu, bez smanjivanja i kompresije, u delovima od 8 MB, do 50 MB po fotografiji, 3 fotografije istovremeno. Traka napretka meri stvarno poslate bajtove i stalno je vidljiva. Dok slanje traje, zatvaranje stranice traži potvrdu, ekran ostaje upaljen, a navigacija u aplikaciji je zaključana. Posle prekida „Nastavi slanje“ (ili automatski kad se veza vrati) nastavlja od poslednjeg potvrđenog dela – dok je stranica otvorena; posle zatvaranja pregledača slanje se ne može nastaviti.
- **Potvrda**: „Hvala na porudžbini“ se prikazuje tek kada server potvrdi da su sve fotografije sačuvane u R2 i porudžbina pređe u status „Nova“.
- **Magneti, privesci, foto na platnu**: nema polja „Količina“ – broj komada je zbir kopija svih izabranih fotografija (npr. 3 slike, jedna 3× = 5 komada). Isto računa i server.
- **Kalendar**: tačno jedna fotografija (u jednoj kopiji) – i kao proizvod i u paketima. Proverava se i u aplikaciji i na serveru.
- **Admin – statusi**: filteri Sve / Nova / U obradi / Završeno. Prvo preuzimanje fotografija prebacuje porudžbinu iz „Nova“ u „U obradi“, a kada se preuzmu sve fotografije – u „Završeno“ (automatski, bez ručnog menjanja). Nezavršena slanja se ne prikazuju u listi.
- **Admin – zvuk**: dok je admin otvoren, na svakih 20 s proverava nove porudžbine; nova porudžbina pusti zvuk, pokaže obaveštenje i broj u naslovu kartice. Zvuk se uključuje/isključuje dugmetom u zaglavlju.
- **Admin – ZIP**: ZIP pravi Worker i šalje ga direktno u Preuzimanja (fotografije u originalu, bez sažimanja). Ime: „Ime Prezime - Proizvod.zip“; za paket „Ime Prezime - Paket.zip“ (folderi po delovima) i posebno za svaki deo paketa („Ime Prezime - Paket - Kalendar (…).zip“); cela porudžbina sa folderima po stavkama. Fotografije sa više kopija imaju u imenu „2x - …“. Za ZIP se koristi CRC32 koji aplikacija izračuna pri slanju (tabela `app_photo_extra`) – zato posle ove verzije treba ponovo pokrenuti `schema.sql`.
- **Admin**: prijava lozinkom (token 7 dana u ovom pregledaču, 5 pogrešnih pokušaja → blokada 15 min). Slike i preuzimanja koriste potpisane linkove koji važe 6 sati. Lista porudžbina, detalj sa fotografijama po proizvodu/boksu, otvaranje i preuzimanje originala, brisanje cele porudžbine dugmetom ×. Fotografije se nikad ne brišu automatski.

## Lokalno testiranje

```
npm install
npx wrangler d1 execute orders --local --file=schema.sql
# .dev.vars: ADMIN_PASSWORD="..."  SESSION_SECRET="..."  (najmanje 32 znaka)
npx wrangler dev
```

## Pri izmenama

- Cene i proizvodi su na dva mesta: `public/app.js` (prikaz) i `src/catalog.js` (cena u porudžbini).
- Posle izmena u `public/` povećajte `CACHE` u `public/sw.js` i `?v=` u `public/index.html`.
