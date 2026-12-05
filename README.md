# Aurora · KUSHT — սեփական սերվերի վրա

Aurora-ն աշխատում է քո սերվերի վրա՝ Claude-ից դուրս։ Մուտքը օգտանունով և գաղտնաբառով է, տվյալները պահվում են սերվերում (SQLite), իսկ ամեն փոփոխություն, որը հասնում է GitHub-ի `main` ճյուղին, ավտոմատ տեղադրվում է սերվերի վրա։

| Դեր | Ինչ է տեսնում |
|---|---|
| Սեփականատեր | Ամբողջ Aurora-ն, հաշիվների կառավարումը, տվյալների ներմուծումը և ներբեռնումը |
| Հաշվապահ | Ամբողջ Aurora-ն, միայն դիտելու համար։ Ոչինչ փոխել չի կարող |
| Մենեջեր | Միայն ներկայության մատյանը |

Իրավունքները ստուգում է սերվերը, ոչ թե միայն էջը։ Մենեջերը չի կարող կարդալ ֆինանսները, իսկ հաշվապահը չի կարող գրել։

## Մեկ անգամվա կարգավորում

1. **Սերվեր։** Hetzner Cloud-ում Ubuntu 22.04 կամ 24.04։ Firewall-ում բաց թող TCP 22, 80 և 443 պորտերը։
2. **Հասցե։** Դոմենի DNS-ում ավելացրու A գրառում, օրինակ `aurora.քո-դոմեն.am` → սերվերի IP։
   Դոմեն չկա՞։ Օգտագործիր `IP-ն-գծիկներով.sslip.io`, օրինակ `203-0-113-7.sslip.io`։
3. **Deploy բանալի։** Սերվերի վրա (Hetzner Console կամ `ssh root@IP`)՝
   ```bash
   ssh-keygen -t ed25519 -f ~/aurora_deploy -N "" -C aurora-deploy
   cat ~/aurora_deploy.pub >> ~/.ssh/authorized_keys
   cat ~/aurora_deploy        # պատճենիր ամբողջ տեքստը, պետք է 4-րդ քայլում
   rm ~/aurora_deploy ~/aurora_deploy.pub
   ```
4. **GitHub secrets։** Repo → Settings → Secrets and variables → Actions → *New repository secret*․
   - `SSH_HOST` — սերվերի IP-ն
   - `SSH_KEY` — 3-րդ քայլի գաղտնի բանալին (ամբողջությամբ)
   - `DOMAIN` — 2-րդ քայլի հասցեն
   - `SETUP_TOKEN` — հորինիր կոդ՝ միայն տառեր ու թվեր, օրինակ `Kusht2026setup`
   - `SSH_USER` — պետք չէ, եթե մտնում ես `root`-ով
5. **Առաջին deploy։** Repo → Actions → *Deploy to server* → *Run workflow*։ Առաջին անգամ այն սերվերի վրա տեղադրում է Docker-ը, ուստի կտևի մի քանի րոպե։
6. **Սեփականատիրոջ հաշիվ։** Բաց արա `https://DOMAIN`, մուտքագրիր `SETUP_TOKEN`-ը, անունդ, օգտանունն ու գաղտնաբառը։
7. **Տվյալների տեղափոխում։** Claude-ի Aurora-ում բաց արա Ֆինանս → «Ներբեռնել բոլոր տվյալները»։ Սերվերի Aurora-ում բաց արա **Հաշիվներ** → «Ներմուծել Aurora-ի ֆայլը» և ընտրիր ներբեռնված ֆայլը։
8. **Մենեջեր և հաշվապահ։** **Հաշիվներ** → «Ավելացնել հաշիվ»։
9. **Հեռախոսում։** Chrome → ⋮ → *Add to Home screen*։ Aurora-ն կբացվի հավելվածի պես։

## Հետագա փոփոխություններ

Ամեն push `main`-ին ավտոմատ թարմացնում է սերվերը (Actions → *Deploy to server*)։ Տվյալները պահվում են Docker volume-ում (`aurora-data`) և deploy-ից չեն ջնջվում։

## Պահուստ

- Սերվերն ամեն օր պահում է ամբողջ տվյալների JSON պատճենը և պահում է վերջին 30-ը (`/data/backups` volume-ի ներսում)։
- Ցանկացած պահի կարող ես ներբեռնել՝ **Հաշիվներ** → «Ներբեռնել բոլոր տվյալները»։

## Եթե մոռացել ես գաղտնաբառը

Սերվերի վրա՝
```bash
cd /opt/aurora
docker compose exec app node server/cli.js list
docker compose exec app node server/cli.js set-password <օգտանուն>
docker compose exec app node server/cli.js add-user <օգտանուն> admin "Անուն"
```

## Կառուցվածք

- `web/index.html` — Aurora-ն, նույն ֆայլը, ինչ Claude-ում
- `web/aurora-adapter.js` — մուտքը, հաշիվները և կապը սերվերի հետ
- `server/server.js` — API, մուտք, իրավունքներ, կենդանի թարմացումներ (SSE), պահուստ։ Արտաքին փաթեթներ չի օգտագործում
- `Caddyfile` — HTTPS (Let's Encrypt-ից ավտոմատ սերտիֆիկատ)
- `.github/workflows/deploy.yml` — ավտոմատ deploy
