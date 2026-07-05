from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1280, 'height': 720})

    # Set light theme via localStorage and reload
    page.add_init_script("""
        localStorage.setItem('erp:theme', 'light');
    """)

    page.goto('http://localhost:3100/login')
    page.wait_for_load_state('networkidle')

    # Screenshot light theme
    page.screenshot(path='/tmp/login-light.png', full_page=True)

    # Inspect input element computed style
    info = page.evaluate("""
    () => {
      const inputs = document.querySelectorAll('input');
      const out = [];
      inputs.forEach(i => {
        const cs = getComputedStyle(i);
        out.push({
          id: i.id,
          placeholder: i.placeholder,
          type: i.type,
          color: cs.color,
          background: cs.backgroundColor,
          webkitTextFillColor: cs.webkitTextFillColor,
        });
      });
      // Also check the data-theme attribute
      const dt = document.documentElement.getAttribute('data-theme');
      // And the body's color
      const bodyCs = getComputedStyle(document.body);
      return {
        dataTheme: dt,
        bodyColor: bodyCs.color,
        bodyBg: bodyCs.backgroundColor,
        inputs: out,
      };
    }
    """)
    print('LIGHT THEME:')
    print(f'  data-theme: {info["dataTheme"]}')
    print(f'  body color: {info["bodyColor"]}')
    print(f'  body bg:    {info["bodyBg"]}')
    print('  inputs:')
    for i in info['inputs']:
        print(f'    #{i["id"]} type={i["type"]} color={i["color"]} webkit={i["webkitTextFillColor"]} bg={i["background"]}')

    browser.close()
