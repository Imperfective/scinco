#!/usr/bin/env bash
# Build and deploy the homepage and the docs to Cloudflare Pages, from this repository.
#   website/site/  static homepage (+ /privacy, /terms, the install scripts) → Pages project scinco-site → scinco.dev
#   website/docs/  Astro Starlight                                   → Pages project scinco-docs → docs.scinco.dev
#
# usage: website/deploy-pages.sh [--dry-run] [--production] [--with-install|--no-install] [site|docs|all]
#   (default)       preview: https://preview.<project>.pages.dev (a Pages branch deploy), where the pages link to
#                   each other and carry noindex. The live domains are not touched.
#   --production    build for scinco.dev / docs.scinco.dev (indexable, links to the real domains), deploy, and
#                   attach the custom domains if missing. Serves the install scripts unless --no-install.
#   --dry-run       build only and say what would be deployed (no Cloudflare calls)
#   --with-install  serve install.sh, install.ps1 (Windows), add-pc.sh and add-pc.ps1 (connect a PC to a hub) at
#                   <site>/<name> (text/plain, 5 minutes cache). Source: this checkout (deploy from an up-to-date
#                   main), or another repository folder in $SCINCO_INSTALL_FROM.
#
# Credentials stay out of the repository: CLOUDFLARE_API_TOKEN (Pages edit, Workers edit, the site's zone) in
# ~/.config/scinco/cloudflare.env, mode 600, or $SCINCO_CLOUDFLARE_ENV. The account id is looked up with the token,
# or taken from CLOUDFLARE_ACCOUNT_ID in that file. Nothing of it is printed, logged or put in argv.
set -euo pipefail
set +x  # never trace: the token is in the environment
root="$(cd "$(dirname "$0")" && pwd)"  # website/
dry=0; prod=0; what=all; with_install=auto
for a in "$@"; do
  case "$a" in
    --dry-run) dry=1 ;;
    --production) prod=1 ;;
    --with-install) with_install=1 ;;
    --no-install) with_install=0 ;;
    site|docs|all) what="$a" ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown argument: $a" >&2; exit 2 ;;
  esac
done
[ "$with_install" = auto ] && with_install=$prod  # a live site without them breaks the install commands

SITE_PROJECT=scinco-site; SITE_DOMAIN=scinco.dev
DOCS_PROJECT=scinco-docs; DOCS_DOMAIN=docs.scinco.dev

build_site() { (cd "$root/site" && node build.mjs); }
build_docs() {
  (cd "$root/docs" && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && ASTRO_TELEMETRY_DISABLED=1 npx astro build)
}
INSTALL_FILES=(install.sh install.ps1 scripts/add-pc.sh scripts/add-pc.ps1)
add_install() {  # put the install scripts into site/dist (the build starts from an empty dist)
  local dist="$root/site/dist" from="${SCINCO_INSTALL_FROM:-$root/..}" f src name
  [ "$with_install" = 1 ] || return 0
  for f in "${INSTALL_FILES[@]}"; do
    src="$from/$f"; name="${f##*/}"
    [ -f "$src" ] || { echo "no $f in $from" >&2; exit 1; }
    case "$name" in
      *.sh) bash -n "$src" || { echo "$f does not parse" >&2; exit 1; } ;;
      # Windows PowerShell 5.1 reads them in the PC's old code page.
      *.ps1) ! LC_ALL=C grep -q '[^ -~[:space:]]' "$src" || { echo "$f must be plain ASCII" >&2; exit 1; } ;;
    esac
    tr -d '\r' < "$src" > "$dist/$name"  # LF also from a Windows checkout
    printf '\n/%s\n  Content-Type: text/plain; charset=utf-8\n  Cache-Control: public, max-age=300\n' "$name" >> "$dist/_headers"
    echo "$name: $src → site/dist/$name"
  done
}
build() {
  [ "$what" = docs ] || { build_site; add_install; }
  [ "$what" = site ] || build_docs
}

if [ "$dry" = 1 ]; then
  build
  [ "$what" = docs ] || echo "dry run: would deploy site/dist to Pages project $SITE_PROJECT"
  [ "$what" = site ] || echo "dry run: would deploy docs/dist to Pages project $DOCS_PROJECT"
  [ "$prod" = 1 ] && echo "dry run: would attach $SITE_DOMAIN and $DOCS_DOMAIN"
  [ "$with_install" = 1 ] && [ "$what" != docs ] && echo "dry run: would serve at the site's root: ${INSTALL_FILES[*]##*/}"
  exit 0
fi

envfile="${SCINCO_CLOUDFLARE_ENV:-$HOME/.config/scinco/cloudflare.env}"
[ -f "$envfile" ] || { echo "missing $envfile (CLOUDFLARE_API_TOKEN=...)" >&2; exit 1; }
perm=$(stat -c %a "$envfile" 2>/dev/null || stat -f %Lp "$envfile")
[ "$perm" = 600 ] || { echo "$envfile must be mode 600 (is $perm): chmod 600 $envfile" >&2; exit 1; }
set -a; . "$envfile"; set +a
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || { echo "CLOUDFLARE_API_TOKEN is not set in $envfile" >&2; exit 1; }

api() {  # api METHOD PATH [JSON] → body on stdout; the token goes in a header read from stdin, not argv
  local method="$1" path="$2" body="${3:-}"
  printf 'header = "Authorization: Bearer %s"\n' "$CLOUDFLARE_API_TOKEN" |
    curl -sS -K - -X "$method" -H 'Content-Type: application/json' ${body:+--data "$body"} \
      "https://api.cloudflare.com/client/v4$path"
}
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let j;try{j=JSON.parse(s)}catch{j={}};const v=new Function("j","return ("+process.argv[1]+")")(j);process.stdout.write(v==null?"":String(v))})' "$1"; }

if [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  CLOUDFLARE_ACCOUNT_ID=$(api GET /accounts | json 'j.success && j.result.length ? j.result[0].id : ""')
  [ -n "$CLOUDFLARE_ACCOUNT_ID" ] || { echo "could not read the account id with this token (needs account access)" >&2; exit 1; }
fi
export CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN
acct="/accounts/$CLOUDFLARE_ACCOUNT_ID"

ensure_project() {  # → prints the project's *.pages.dev subdomain
  local p="$1" sub
  sub=$(api GET "$acct/pages/projects/$p" | json 'j.success ? j.result.subdomain : ""')
  if [ -z "$sub" ]; then
    echo "creating Pages project $p" >&2
    sub=$(api POST "$acct/pages/projects" "{\"name\":\"$p\",\"production_branch\":\"main\"}" |
      json 'j.success ? j.result.subdomain : ""')
    [ -n "$sub" ] || { echo "could not create Pages project $p" >&2; exit 1; }
  fi
  echo "$sub"
}
site_sub=$(ensure_project "$SITE_PROJECT")
docs_sub=$(ensure_project "$DOCS_PROJECT")

if [ "$prod" = 1 ]; then
  export SCINCO_SITE_URL="https://$SITE_DOMAIN" SCINCO_DOCS_URL="https://$DOCS_DOMAIN"
  unset SCINCO_NOINDEX
else
  export SCINCO_SITE_URL="https://preview.$site_sub" SCINCO_DOCS_URL="https://preview.$docs_sub" SCINCO_NOINDEX=1
fi
build

branch=preview; [ "$prod" = 1 ] && branch=main  # main is the projects' production branch
WRANGLER="npx --yes wrangler@4"
deploy() {  # project dir domain
  local project="$1" dir="$2" domain="$3"
  echo "deploying $dir → $project"
  $WRANGLER pages deploy "$dir" --project-name "$project" --branch "$branch" --commit-dirty=true
  if [ "$prod" = 1 ]; then
    local has
    has=$(api GET "$acct/pages/projects/$project/domains" | json "j.success && j.result.some(d => d.name === '$domain') ? 1 : 0")
    if [ "$has" != 1 ]; then
      echo "attaching $domain to $project"
      api POST "$acct/pages/projects/$project/domains" "{\"name\":\"$domain\"}" |
        json 'j.success ? "ok (Cloudflare adds the DNS record when the zone is on this account)" : JSON.stringify(j.errors)'; echo
    fi
  fi
}
[ "$what" = docs ] || deploy "$SITE_PROJECT" "$root/site/dist" "$SITE_DOMAIN"
[ "$what" = site ] || deploy "$DOCS_PROJECT" "$root/docs/dist" "$DOCS_DOMAIN"
echo "site: $SCINCO_SITE_URL"
echo "docs: $SCINCO_DOCS_URL"
