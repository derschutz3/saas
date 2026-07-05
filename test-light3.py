from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1280, 'height': 720})

    page.add_init_script("""
        localStorage.setItem('erp:theme', 'light');
    """)

    # Login first
    page.goto('http://localhost:3100/login')
    page.wait_for_load_state('networkidle')
    page.click('button:has-text("Master Admin")')
    page.wait_for_timeout(200)
    page.click('button:has-text("Autenticar")')
    page.wait_for_url('**/admin', timeout=10000)

    # Go to admin/users and try the new user modal
    page.goto('http://localhost:3100/admin/users')
    page.wait_for_load_state('networkidle')
    page.wait_for_timeout(500)

    # Open new user modal if present
    try:
        page.click('button:has-text("Novo usuário")', timeout=2000)
        page.wait_for_timeout(400)
    except Exception as e:
        print('Could not open new user modal:', e)

    # Type into all visible inputs
    inputs = page.locator('input:visible').all()
    print(f'Found {len(inputs)} visible inputs')
    for i, inp in enumerate(inputs):
        try:
            inp.fill('TEST_TEXT')
        except Exception as e:
            print(f'  input {i} could not fill:', e)

    # Screenshot
    page.screenshot(path='/tmp/light_admin_users_filled.png', full_page=True)

    # Now check computed style of all inputs (color of the typed value)
    info = page.evaluate("""
    () => {
      const inputs = document.querySelectorAll('input, textarea, select');
      const out = [];
      inputs.forEach(i => {
        const cs = getComputedStyle(i);
        out.push({
          tag: i.tagName,
          type: i.type || '',
          placeholder: i.placeholder || '',
          value: i.value || '',
          color: cs.color,
          webkitTextFillColor: cs.webkitTextFillColor,
          background: cs.backgroundColor,
          visible: i.offsetParent !== null,
        });
      });
      return out;
    }
    """)
    print(f'\\n--- /admin/users modal ---')
    for i in info:
        if i['visible']:
            print(f'  {i["tag"]} type={i["type"]} color={i["color"]} webkit={i["webkitTextFillColor"]} bg={i["background"]} val="{i["value"][:30]}"')

    # Also check tenant/users on app
    page.goto('http://localhost:3100/app/users')
    page.wait_for_load_state('networkidle')
    page.wait_for_timeout(500)
    try:
        page.click('button:has-text("Novo usuário")', timeout=2000)
        page.wait_for_timeout(400)
    except Exception:
        pass
    inputs2 = page.locator('input:visible').all()
    print(f'\\n/app/users found {len(inputs2)} visible inputs')
    for inp in inputs2:
        try:
            inp.fill('TEXTO_DE_TESTE')
        except Exception:
            pass
    page.screenshot(path='/tmp/light_app_users_filled.png', full_page=True)

    # Check the order new page
    page.goto('http://localhost:3100/app/orders/new')
    page.wait_for_load_state('networkidle')
    page.wait_for_timeout(500)
    inputs3 = page.locator('input:visible').all()
    print(f'\\n/app/orders/new found {len(inputs3)} visible inputs')
    for inp in inputs3[:5]:
        try:
            inp.fill('PEDIDO_TESTE')
        except Exception:
            pass
    page.screenshot(path='/tmp/light_orders_new.png', full_page=True)

    browser.close()
