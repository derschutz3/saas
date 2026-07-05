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

    # Try Quick Login admin (fills the form, then submit)
    page.click('button:has-text("Master Admin")')
    page.wait_for_timeout(200)
    page.click('button:has-text("Autenticar")')
    page.wait_for_url('**/admin', timeout=10000)
    print('Logged in as admin')

    # Test various pages
    for path in ['/admin/users', '/app/users', '/app/settings', '/app/profile', '/app/marketplace', '/app/fiscal']:
        try:
            page.goto(f'http://localhost:3100{path}')
            page.wait_for_load_state('networkidle')
            page.wait_for_timeout(500)

            info = page.evaluate("""
            () => {
              const inputs = document.querySelectorAll('input, textarea, select');
              const out = [];
              inputs.forEach(i => {
                const cs = getComputedStyle(i);
                out.push({
                  tag: i.tagName,
                  type: i.type || '',
                  name: i.name || '',
                  placeholder: i.placeholder || '',
                  color: cs.color,
                  webkitTextFillColor: cs.webkitTextFillColor,
                  background: cs.backgroundColor,
                  visible: i.offsetParent !== null,
                });
              });
              return {
                url: location.pathname,
                dataTheme: document.documentElement.getAttribute('data-theme'),
                bodyColor: getComputedStyle(document.body).color,
                bodyBg: getComputedStyle(document.body).backgroundColor,
                inputs: out,
              };
            }
            """)
            print(f'\\n--- {path} ---')
            print(f'  data-theme: {info["dataTheme"]}, body color: {info["bodyColor"]}, body bg: {info["bodyBg"]}')
            print(f'  {len(info["inputs"])} inputs/textareas/selects')
            for i in info['inputs'][:8]:
                visible = 'OK ' if i['visible'] else 'HID'
                # Determine contrast: white text on light bg = bad
                color = i['color']
                bg = i['background']
                print(f'    [{visible}] {i["tag"]} type={i["type"]} color={color} bg={bg} placeholder={i["placeholder"][:30]}')
            page.screenshot(path=f'/tmp/light{path.replace("/", "_")}.png', full_page=False)
        except Exception as e:
            print(f'\\n--- {path} ERROR: {e} ---')

    browser.close()
