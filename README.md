# GRE Tunnel Manager

مدیریت تونل GRE بین **سرور ایران** و **سرور خارج** همراه با پیکربندی خودکار پنل **3x-ui / Xray**:
ساخت inbound از نوع `tunnel`، ساخت outbound از نوع `vless`، نوشتن قاعده routing و تست زنجیره.

این ابزار برای این سناریو ساخته شده است: کاربر به سرور ایران وصل می‌شود، ترافیک از تونل GRE به سرور خارج
می‌رود و از آنجا با VLESS به مقصد نهایی می‌رسد؛ همه‌چیز در یک منوی تعاملی یا با دستورهای قابل اسکریپت.

---

## پیش‌نیازها

| مورد | توضیح |
|---|---|
| سیستم عامل | Debian/Ubuntu، RHEL/Alma/Rocky (bash 4+) |
| دستورهای پایه | `ip` (iproute2)، `iptables`، `jq`، `curl`، `flock` |
| پنل | 3x-ui نسخه v2.x یا v3.x (تأییدشده روی v3.12) با Xray 25.8.3+ (پروتکل `tunnel`) |
| دسترسی | root روی هر دو سرور |
| شبکه | اجازه پروتکل GRE (شماره 47) در فایروال سمت ایران |

Xray از نسخه 25.8.3 پروتکل `dokodemo-door` را با نام `tunnel` جایگزین کرده است؛ این ابزار خودش
پروتکل پشتیبانی‌شده را از `xray version` تشخیص می‌دهد و همان را در inbound می‌نویسد.

---

## نصب

نصب با یک دستور (روی سرور ایران و سرور خارج):

```bash
git clone https://github.com/HonorPing/gre-manager.git /tmp/gre-manager && sudo bash /tmp/gre-manager/install.sh
```

مخزن خصوصی است؛ هنگام clone نام کاربری گیت‌هاب و یک Personal Access Token (با دسترسی `repo`) را به‌عنوان رمز وارد کنید. اگر `gh` نصب است: `gh repo clone HonorPing/gre-manager /tmp/gre-manager`.

اگر نسخه‌ای قدیمی نصب است، همین دستور آن را به‌روزرسانی می‌کند. پس از نصب:

```bash
sudo gre-manager          # منوی تعاملی
sudo gre-manager --help   # فهرست دستورها
```

کارهایی که نصب‌کننده انجام می‌دهد:

1. نصب خودکار پیش‌نیازهای غایب (`jq`، `curl`، `iproute2`، `iptables`، `gzip`) با apt/dnf/yum
2. کپی برنامه‌ها در `/usr/local/lib/gre-manager` و لینک اجرایی `/usr/local/bin/gre-manager`
3. ساخت `/etc/gre-manager` با مجوز 700 و ساختار داده‌های پنل
4. نگه‌داشتن نسخه قبلی در `/usr/local/lib/gre-manager.prev` برای بازگشت سریع

نصب نسخه تازه از روی کلون موجود:

```bash
sudo ./install.sh         # نصب/ارتقا
sudo ./update.sh          # به‌روزرسانی از کلون تازه (نسخه قبلی در /usr/local/lib/gre-manager.bak)
sudo ./uninstall.sh       # حذف؛ داده‌ها پیش‌فرض می‌مانند (--purge برای حذف کامل)
```

### به‌روزرسانی و نسخه‌ها

```bash
sudo gre-manager update --check          # مقایسه نسخه نصب‌شده با آخرین نسخه (بدون تغییر)
sudo gre-manager update                  # به‌روزرسانی کامل با تأیید و بازگشت خودکار در صورت خطا
sudo gre-manager update --check --json   # خروجی ماشین‌خوان (پنل وب از همین استفاده می‌کند)
```

`update` فقط وقتی «موفق» می‌گوید که همه اجزا واقعاً عوض شده باشند: نسخه CLI، اسکریپت‌های `core/`، بک‌اند پنل، فرانت پنل و `openapi.yaml` بعد از نصب از روی دیسک خوانده و با بستهٔ staged مقایسه می‌شوند؛ پنل قبل از جای‌گذاری از سورس جدید ساخته می‌شود و اگر هر بررسی شکست بخورد، نسخه قبلی برمی‌گردد و وضعیت `failed` در `/etc/gre-manager/web/update.json` ثبت می‌شود.

کدهای خروج `--check`: `0` به‌روز، `10` به‌روزرسانی موجود، `2` بررسی نسخه ناموفق (اینترنت/GitHub در دسترس نیست؛ نسخهٔ نصب‌شده نمایش داده می‌شود و هیچ «Latest» جعلی ساخته نمی‌شود).

نسخهٔ هر جزء در پنل وب، صفحهٔ **تنظیمات ← نسخه سیستم** دیده می‌شود (نصب‌شده، آخرین نسخه، شناسه بیلد، آخرین به‌روزرسانی و نسخهٔ تک‌تک اجزا).

---

## شروع سریع (۵ گام)

### ۱) ثبت پنل‌ها

```bash
# پنل ایران (همان پنلی که کاربر به آن وصل می‌شود)
sudo gre-manager panel add --name iran --host 127.0.0.1 --port 2053 \
     --username admin --password '***' --role iran

# پنل سرور خارج
sudo gre-manager panel add --name de --host 203.0.113.9 --port 2053 \
     --username admin --password '***' --role foreign --public-ip 203.0.113.9

sudo gre-manager panel test iran      # ورود و دریافت تنظیمات Xray
```

اگر پنل توکن API دارد، `--api-token <token>` بدهید تا از مسیر `Authorization: Bearer` استفاده شود؛
در غیر این صورت ورود با نام کاربری/رمز و کوکی انجام می‌شود (کوکی با مجوز 600 ذخیره می‌شود).

### ۲) ساخت تونل GRE

```bash
sudo gre-manager add --name gre-de --remote-ip 203.0.113.9 --mtu 1390
sudo gre-manager list
sudo gre-manager test gre-de
```

زیرشبکه به‌صورت خودکار از بازه `10.10.0.0/16` و به‌شکل `/30` تخصیص می‌یابد (قابل تغییر با `--subnet`).
برای هر تونل یک unit در systemd ساخته می‌شود (`gre-<name>.service`) که interface، مسیر و قواعد
فایروال را در boot بازمی‌گرداند.

### ۳) آماده‌سازی سرور خارج

```bash
sudo gre-manager remote gre-de              # دستورهای آماده برای کپی روی سرور خارج
sudo gre-manager remote gre-de --print      # اسکریپت کامل
```

ساده‌ترین راه: اسکریپت را از همان کلون به سرور خارج کپی و اجرا کنید:

```bash
scp remote-install.sh root@<IP سرور خارج>:/tmp/
ssh root@<IP سرور خارج> 'bash /tmp/remote-install.sh \
  --name gre-de --iran-ip <IP ایران> --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2'
```

اگر `install_source` را در تنظیمات به آدرسی عمومی تنظیم کنید، نسخه تک‌خطی هم کار می‌کند:

```bash
curl -fsSL "<install_source>/remote-install.sh" | bash -s -- \
  --name gre-de --iran-ip <IP ایران> --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2
```

`remote-install.sh` سمت خارج را کامل می‌کند: interface `gir-*`، آدرس‌ها، `rp_filter`، قواعد iptables،
unit با نام `gre-<name>-remote.service`، و دستورهای `--status` / `--down` / `--uninstall` برای مدیریت.
اجرای دوباره همان اسکریپت بی‌خطر است (idempotent).

### ۴) inbound تونل روی پنل ایران

```bash
sudo gre-manager tunnel add --panel iran --port 232 --tunnel gre-de --target-address 10.10.0.2
sudo gre-manager tunnel list
```

در پنل ایران inbound از نوع `tunnel` با `portMap` خالی و `rewritePort` ساخته می‌شود؛ مقصد پیش‌فرض
IP خارجی تونل است. Xray نسخه 26 مقادیر `portMap` را باید به‌شکل `"host:port"` بگیرد (رشته)، نه عدد؛
ابزار همین شکل را می‌نویسد.

### ۵) VLESS سمت خارج + outbound + قاعده routing

```bash
# روی سرور خارج: ساخت inbound VLESS و گرفتن لینک
sudo gre-manager vless add --panel de --name de-main --port 443
sudo gre-manager vless link de-main

# روی سرور ایران: outbound بر اساس همان لینک (آدرس با IP تونل جایگزین می‌شود)
sudo gre-manager outbound add --link 'vless://...' --tunnel gre-de
sudo gre-manager route add --panel iran --inbound-tag in-232-tcp --outbound-tag out-de-vless-443

# بررسی نهایی کل زنجیره
sudo gre-manager map add --name map-de-232 --tunnel gre-de --panel iran \
     --inbound in-232-tcp --outbound out-de-vless-443 --remote-service 443
sudo gre-manager map test map-de-232
```

قاعده routing بلافاصله **بعد از قاعده `api` و قبل از قواعد `block`** درج می‌شود تا ترافیک تونل
توسط `geoip:private` بلاک نشود (این ترتیب در `modules/xui/routing.sh` اعمال و در `route check` بررسی می‌شود).

---

## دستورها

```text
gre-manager                          منوی تعاملی
gre-manager help | --help            فهرست دستورها
gre-manager version                  نسخه
gre-manager list                     فهرست تونل‌ها
gre-manager add [گزینه‌ها]           ساخت تونل GRE
gre-manager edit <name>              ویرایش تونل
gre-manager start|stop|restart <n>   کنترل سرویس
gre-manager delete <name>            حذف تونل (interface + unit + قواعد)
gre-manager test [name]              تست تونل(ها)
gre-manager remote <name> [--print]  دستورهای سمت خارج
gre-manager server <add|list|show|edit|probe|delete>   رجیستری سرورهای ایران/خارج
gre-manager mtunnel <create|list|show|status|test|start|stop|restart|delete|deploy>
gre-manager topology                 نقشه سرورها و تونل‌ها
gre-manager migrate [--dry-run]      مهاجرت داده نسخه ۱ به schema 2 (با بکاپ)
gre-manager panel <add|list|show|edit|delete|test>
gre-manager tunnel <add|list|show|edit|delete>
gre-manager vless <add|list|show|link|delete>
gre-manager outbound <add|list|show|test|delete>
gre-manager route <list|add|delete|destination|check>
gre-manager map <add|list|show|test|all-test|delete>
gre-manager status                   وضعیت همه پنل‌ها
gre-manager diag [panel]             عیب‌یابی (kernel، GRE، پنل، Xray، فایروال)
gre-manager backup | restore <file>
gre-manager logs [n]                 نمایش لاگ
gre-manager settings                 تنظیمات
```

### گزینه‌های `add`

```text
--name <name>          نام تونل (مثلاً gre-de)
--remote-ip <ip>       IP عمومی سرور خارجی
--local-ip <ip>        IP عمومی سرور ایران (پیش‌فرض: تشخیص خودکار)
--interface <if>       نام interface (پیش‌فرض: همان نام تونل)
--subnet <cidr>        زیرشبکه /30 (پیش‌فرض: تخصیص خودکار)
--mtu <n>              MTU (پیش‌فرض 1390)
--ttl <n>              TTL (پیش‌فرض 64)
--key <n>              کلید GRE (0..4294967295)
--no-start             سرویس start نشود
--no-firewall          قاعده فایروال اضافه نشود
```

---

## چند سرور، چند تونل

هر تونل می‌تواند بین دو سرور ثبت‌شده ساخته شود: یکی ایران و یکی خارج. یک سرور ایران می‌تواند
چند سرور خارج داشته باشد و روی هر جفت سرور چند تونل مستقل ساخته شود؛ هر تونل interface،
سرویس systemd، قواعد فایروال و زیرشبکه جدا دارد، پس ری‌استارت یا حذف یکی به بقیه دست نمی‌زند.

```bash
# ۱) ثبت سرورها (IP عمومی + اختیاری SSH)
sudo gre-manager server add --id iran-1 --role iran --public-ip 203.0.113.5
sudo gre-manager server add --id de-1   --role foreign --public-ip 198.51.100.9 \
     --ssh-host 198.51.100.9 --ssh-user root --ssh-key /root/.ssh/id_ed25519

# ۲) ساخت تونل (زیرشبکه خودکار یا دستی)
sudo gre-manager mtunnel create --name gre-de --iran iran-1 --foreign de-1

# ۳) اجرای سمت خارجی روی سرور خارجی (اگر SSH فعال باشد)
sudo gre-manager mtunnel deploy gre-de

# وضعیت
sudo gre-manager mtunnel list --foreign de-1
sudo gre-manager mtunnel status gre-de
sudo gre-manager topology
```

تونل‌هایی که سرور ایرانشان همین میزبان نیست، فقط ثبت می‌شوند و هیچ تغییر شبکه‌ای روی این
میزبان انجام نمی‌دهند؛ عملیات محلی (`start/stop/test`) برای آن‌ها پیام خطای روشن می‌دهد.
گزینه‌های `mtunnel create`: `--interface`، `--foreign-interface`، `--subnet`، `--mtu`،
`--ttl`، `--key`، `--no-start`، `--no-firewall`، `-y`.

### مهاجرت از نسخه قبل

```bash
sudo gre-manager migrate --dry-run   # فقط نمایش نقشه مهاجرت
sudo gre-manager migrate             # بکاپ + ارتقا به schema 2
```

مهاجرت هیچ فیلد قبلی را حذف یا بازنویسی نمی‌کند: فقط `schema_version`، `server_iran`،
`server_foreign`، `interface_iran` و `interface_foreign` اضافه می‌شوند و سرورها از روی
IP عمومی همان رکوردها ساخته می‌شوند. اجرای دوباره بی‌خطر است و قبل از تغییر، آرشیو
`pre-migrate` گرفته می‌شود.

---

## تنظیمات

`sudo gre-manager settings` این مقادیر را در `/etc/gre-manager/config.json` نگه می‌دارد:

| کلید | پیش‌فرض | توضیح |
|---|---|---|
| `range` | `10.10.0.0/16` | بازه تخصیص زیرشبکه تونل‌ها |
| `mtu` | `1390` | MTU پیش‌فرض تونل |
| `ttl` | `64` | TTL پیش‌فرض |
| `ping_count` | `3` | تعداد پینگ در تست |
| `backup_keep` | `10` | تعداد پشتیبان نگه‌داری‌شده |
| `firewall_auto` | `true` | مدیریت خودکار iptables |
| `install_source` | خالی | آدرس آینه برای `remote-install.sh` |
| `xray_protocol_pref` | `auto` | انتخاب `tunnel` یا `dokodemo-door` |

---

## ساختار داده و پشتیبان

```text
/etc/gre-manager/
├── config.json              تنظیمات
├── tunnels/<name>.json      رکورد هر تونل
├── servers/<id>.json        سرورهای ایران/خارج (schema 2)
├── xui/panels/              پنل‌ها (رمز در فایل با مجوز 600)
├── xui/inbounds/            رکورد inbound ها
├── xui/outbounds/           رکورد outbound ها
├── xui/mappings/            زنجیره‌های سرویس
├── state/allocations.json   زیرشبکه‌های تخصیص‌یافته
├── state/migrations.json    تاریخچه مهاجرت‌ها
└── backups/                 پشتیبان‌های JSON
```

`gre-manager backup` یک آرشیو tar.gz با مجوز 600 می‌سازد؛ `restore` قبل از بازنویسی، از وضعیت فعلی
پشتیبان می‌گیرد. لاگ در `/var/log/gre-manager/gre-manager.log` و با چرخش ۵ مگابایتی نوشته می‌شود.

---

## عیب‌یابی

```bash
sudo gre-manager diag            # بررسی ماژول gre، sysctl، قواعد، دسترسی پنل، نسخه Xray
sudo gre-manager logs 100
sudo gre-manager test gre-de
sudo gre-manager map test map-de-232
```

| نشانه | بررسی |
|---|---|
| `interface` ساخته نمی‌شود | `lsmod \| grep gre`، نصب `kmod`، دسترسی root |
| پینگ تونل قطع است | قاعده `-p gre -s <IP خارجی>` در iptables سمت ایران و خارج |
| MTU پایین لازم است | `gre-manager edit gre-xx` و تغییر MTU (برای PPPoE معمولاً 1380–1390) |
| inbound در config نیست | `gre-manager route check iran` و ری‌استارت Xray در پنل |
| VLESS از GRE در دسترس نیست | `gre-manager outbound test out-de-vless-443`؛ آدرس باید IP تونل باشد نه IP عمومی |

---

## محدودیت‌ها

- تونل GRE رمزنگاری ندارد؛ فقط برای انتقال ترافیک VLESS استفاده کنید.
- این ابزار پنل را از طریق API مدیریت می‌کند و تنظیمات را در پنل ذخیره می‌کند؛ تغییر دستی inbound ها
  می‌تواند رکوردهای محلی را ناهمگام کند (`map test` این را نشان می‌دهد).
- ساخت interface در این مخزن فقط با سرویس systemd یا اجرای root ممکن است؛ در محیط container بدون
  `CAP_NET_ADMIN` تست GRE واقعی انجام نمی‌شود (تست‌ها با mock `ip` اجرا می‌شوند).
- `portMap` در Xray 26 فقط شکل رشته‌ای `"host:port"` را می‌پذیرد؛ وارد کردن عدد باعث خطای
  `failed to build inbound handler` می‌شود.

---

## تست

```bash
bash tests/run.sh          # تست‌های واحد و یکپارچه با mock ip/iptables
bash tests/e2e-xui.sh      # E2E روی پنل 3x-ui واقعی (نیازمند پنل در حال اجرا)
```

`tests/run.sh` بدون root و بدون تغییر سیستم اجرا می‌شود: `ip`، `iptables` و `systemctl` با نسخه‌های
mock جایگزین می‌شوند و همه داده‌ها در یک پوشه موقت ساخته می‌شوند.
