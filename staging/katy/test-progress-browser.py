"""Browser smoke tests for assembled RC overlay; no real account or backend is used.

Run with Playwright + Chromium, against Vite configured with:
VITE_SUPABASE_URL=https://catty-test.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test
python staging/katy/test-progress-browser.py
"""
import base64
import json
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse, parse_qs
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get("CATTY_TEST_URL", "http://127.0.0.1:5173")
ARTIFACTS = Path(os.environ.get("CATTY_TEST_ARTIFACTS", "/tmp/catty-progress-artifacts"))
ARTIFACTS.mkdir(parents=True, exist_ok=True)
USER = "00000000-0000-4000-8000-000000000001"
OTHER = "00000000-0000-4000-8000-000000000002"
now = datetime.now(timezone.utc)
profile = {"username": "qa_catty", "level": "B2", "tone": 1}
sessions = [{"ended_at": (now - timedelta(days=offset)).isoformat()} for offset in (0, 0, 1, 2, 10)]
memory = []
other_memory = [{"id": "other", "original": "Private other account", "corrected": "Other", "category": "other", "created_at": now.isoformat()}]
state = {"fail_read": False, "fail_write": False}
requests = []

def b64(value):
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")

def session_for(owner):
    user = {"id": owner, "aud": "authenticated", "role": "authenticated", "email": "fixture@example.invalid", "app_metadata": {}, "user_metadata": {}, "created_at": now.isoformat()}
    exp = int((now + timedelta(hours=2)).timestamp())
    token = b64({"alg": "HS256", "typ": "JWT"}) + "." + b64({"sub": owner, "exp": exp, "role": "authenticated", "aud": "authenticated"}) + ".fixture"
    return {"access_token": token, "refresh_token": "fixture", "token_type": "bearer", "expires_at": exp, "expires_in": 7200, "user": user}

def handler(route):
    request = route.request
    parsed = urlparse(request.url)
    path = parsed.path
    if path.startswith("/auth/v1/"):
        return route.fulfill(status=200, json=session_for(USER)["user"], headers={"access-control-allow-origin": "*"})
    if not path.startswith("/rest/v1/"):
        return route.abort()
    table = path.rsplit("/", 1)[-1]
    params = parse_qs(parsed.query)
    owner = params.get("user_id", [""])[0].removeprefix("eq.")
    headers = {"access-control-allow-origin": "*", "access-control-expose-headers": "content-range", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS"}
    if request.method == "OPTIONS":
        return route.fulfill(status=200, headers=headers, body="")
    if request.method == "POST":
        body = request.post_data_json
        owner = body["user_id"]
    assert owner in (USER, OTHER), f"Request lacks account scope: {request.url}"
    requests.append((request.method, table, owner))
    if request.method == "GET" and state["fail_read"]:
        return route.fulfill(status=500, headers=headers, json={"message": "Test read error"})
    if table == "catty_profiles":
        return route.fulfill(status=200, headers=headers, json=profile)
    if table == "practice_sessions":
        return route.fulfill(status=200, headers=headers, json=sessions if owner == USER else [])
    rows = memory if owner == USER else other_memory
    if request.method in ("POST", "DELETE") and state["fail_write"]:
        return route.fulfill(status=500, headers=headers, json={"message":"Test write error"})
    if request.method == "POST":
        rows.insert(0, {**request.post_data_json, "id": f"fixture-{len(rows)}", "created_at": now.isoformat()})
        return route.fulfill(status=201, headers=headers, body="")
    if request.method == "DELETE":
        rows.clear()
        return route.fulfill(status=204, headers=headers, body="")
    return route.fulfill(status=200, headers=headers, json=rows)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"), args=["--no-sandbox", "--disable-dev-shm-usage"])
    context = browser.new_context(viewport={"width":1440,"height":900}, timezone_id="America/Sao_Paulo", service_workers="block")
    context.route("https://catty-test.supabase.co/**", handler)
    context.route("**/api/auth-check", lambda r: r.fulfill(json={"guest_mode":False}))
    context.add_init_script("localStorage.setItem('sb-catty-test-auth-token', " + json.dumps(json.dumps(session_for(USER))) + ");")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(URL, wait_until="domcontentloaded")
    page.get_by_role("button", name="Progresso", exact=True).click()
    expect(page.get_by_text("Sessões praticadas", exact=True)).to_be_visible()
    expect(page.locator(".progress-value").nth(0)).to_have_text("5")
    expect(page.locator(".progress-value").nth(1)).to_have_text("B2")
    expect(page.locator(".progress-value").nth(2)).to_have_text("3 dias")
    expect(page.locator(".progress-value").nth(3)).to_have_text("0")
    expect(page.get_by_text("Sua memória começa aqui")).to_be_visible()
    page.screenshot(path=str(ARTIFACTS/"desktop-empty.png"), full_page=True)
    page.get_by_role("button", name="30 dias").click()
    expect(page.locator(".progress-chart li")).to_have_count(30)
    expect(page.locator(".progress-chart-total strong")).to_have_text("5")
    page.get_by_role("button", name="7 dias").click()
    expect(page.locator(".progress-chart-total strong")).to_have_text("4")
    add = page.get_by_role("button", name="Nova correção")
    add.click()
    expect(page.get_by_role("dialog")).to_be_visible()
    page.keyboard.press("Escape")
    expect(add).to_be_focused()
    add.click()
    page.get_by_label("Frase original").fill("I go yesterday")
    page.get_by_label("Correção", exact=True).fill("I went yesterday")
    state["fail_write"] = True
    page.get_by_role("button", name="Guardar correção").click()
    expect(page.get_by_role("dialog").get_by_role("alert")).to_be_visible()
    assert len(memory) == 0
    state["fail_write"] = False
    page.get_by_role("button", name="Guardar correção").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.locator(".progress-value").nth(3)).to_have_text("1")
    page.reload(wait_until="domcontentloaded")
    page.get_by_role("button", name="Progresso", exact=True).click()
    expect(page.get_by_text("I went yesterday", exact=True)).to_be_visible()
    page.get_by_label("Pesquisar correções").fill("no match")
    expect(page.get_by_text("Nenhuma correção encontrada")).to_be_visible()
    page.get_by_role("button", name="Limpar filtros").click()
    page.get_by_label("Filtrar categoria").select_option("vocabulary")
    expect(page.get_by_text("Nenhuma correção encontrada")).to_be_visible()
    page.get_by_role("button", name="Limpar filtros").click()
    page.get_by_role("button", name="Revisar", exact=True).click()
    expect(page.get_by_role("dialog").get_by_text("I go yesterday")).to_be_visible()
    page.get_by_role("button", name="Mostrar correção").click()
    expect(page.get_by_role("dialog").get_by_text("I went yesterday")).to_be_visible()
    page.get_by_role("button", name="Concluir").click()
    page.screenshot(path=str(ARTIFACTS/"desktop-history.png"), full_page=True)
    for width in (320,375,768,1024,1440):
        page.set_viewport_size({"width":width,"height":900})
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), (width, page.evaluate("""() => [...document.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(e => [e.tagName, e.className?.baseVal || e.className, Math.round(e.getBoundingClientRect().right)]).slice(0,20)"""))
        page.screenshot(path=str(ARTIFACTS/f"progress-{width}.png"), full_page=True)
        page.get_by_role("button",name="30 dias").click()
        expect(page.locator(".progress-chart li")).to_have_count(30)
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"30-day horizontal overflow at {width}px"
        page.get_by_role("button",name="7 dias").click()
        print(f"PASS responsive {width}px")
    page.set_viewport_size({"width":375,"height":812})
    page.get_by_role("button", name="Excluir memória").click()
    page.get_by_role("button",name="Cancelar").click()
    expect(page.get_by_text("I went yesterday", exact=True)).to_be_visible()
    page.get_by_role("button", name="Excluir memória").click()
    page.get_by_role("button", name="Confirmar exclusão").click()
    expect(page.get_by_text("Sua memória começa aqui")).to_be_visible()
    assert len(memory) == 0 and len(other_memory) == 1
    page.get_by_role("button", name="Praticar com a Catty").click()
    expect(page.get_by_role("button", name="Começar conversa")).to_be_visible()
    state["fail_read"] = True
    page.reload(wait_until="domcontentloaded")
    page.get_by_role("button", name="Progresso", exact=True).click()
    expect(page.get_by_role("alert")).to_contain_text("Não foi possível carregar")
    expect(page.locator(".progress-value").nth(0)).to_have_text("—")
    state["fail_read"] = False
    page.get_by_role("button", name="Tentar novamente").click()
    expect(page.locator(".progress-value").nth(0)).to_have_text("5")
    assert not errors, errors
    assert all(owner == USER for _,_,owner in requests)
    context.close()
    # A different account sees its own persisted correction and true zero sessions.
    other = browser.new_context(viewport={"width":720,"height":900},device_scale_factor=2,service_workers="block")
    other.route("https://catty-test.supabase.co/**", handler)
    other.route("**/api/auth-check", lambda r: r.fulfill(json={"guest_mode":False}))
    other.add_init_script("localStorage.setItem('sb-catty-test-auth-token', " + json.dumps(json.dumps(session_for(OTHER))) + ");")
    other_page = other.new_page()
    other_page.goto(URL,wait_until="domcontentloaded")
    other_page.get_by_role("button",name="Progresso",exact=True).click()
    expect(other_page.locator(".progress-value").nth(0)).to_have_text("0")
    expect(other_page.locator(".progress-value").nth(2)).to_have_text("0 dias")
    expect(other_page.get_by_text("Private other account",exact=True)).to_be_visible()
    expect(other_page.get_by_text("I went yesterday",exact=True)).to_have_count(0)
    assert other_page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    other.close()
    visitor = browser.new_context(viewport={"width":320,"height":812},service_workers="block")
    visitor.route("**/api/auth-check", lambda r: r.fulfill(json={"guest_mode":True}))
    p = visitor.new_page()
    p.goto(URL,wait_until="domcontentloaded")
    p.get_by_role("button",name="Progresso",exact=True).click()
    expect(p.get_by_text("Modo visitante: o histórico não é salvo.")).to_be_visible()
    expect(p.locator(".progress-value").nth(0)).to_have_text("—")
    assert p.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    visitor.close()
    browser.close()
    print("PASS browser: metrics, periods, save error/retry, persistence, search/filter, review, delete/cancel, CTA, reload error/retry, guest and responsive widths.")
