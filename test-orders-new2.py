from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    page.add_init_script("localStorage.setItem('erp:theme', 'light');")

    # Direct navigation via setting localStorage and using already-set token
    # First, login
    page.goto('http://localhost:3100/login')
    page.wait_for_load_state('networkidle')
    page.fill('input#email', 'admin@demo.com')
    page.fill('input#password', 'admin123')
    page.click('button:has-text("Autenticar")')
    page.wait_for_timeout(3000)
    print('Current URL after auth:', page.url)

    # Force navigate
    page.goto('http://localhost:3100/app/orders/new')
    page.wait_for_load_state('networkidle')
    page.wait_for_timeout(1500)
    print('Final URL:', page.url)

    # Inspect problematic text
    info = page.evaluate("""
    () => {
      const all = document.querySelectorAll('h1, h2, h3, h4, p, span, div, input, textarea, label, button');
      const whites = [];
      for (const el of all) {
        const cs = getComputedStyle(el);
        const rgb = cs.color.match(/\\d+/g) || [];
        const r = parseInt(rgb[0] || 0);
        const g = parseInt(rgb[1] || 0);
        const b = parseInt(rgb[2] || 0);
        if (r > 240 && g > 240 && b > 240 && el.offsetParent !== null) {
          const text = (el.innerText || el.placeholder || el.value || '').slice(0, 60);
          if (text && text.length > 0) {
            whites.push({
              tag: el.tagName,
              classes: (el.className || '').slice(0, 250),
              text: text.replace(/\\n/g, ' '),
              color: cs.color,
              bg: cs.backgroundColor,
            });
          }
        }
      }
      return whites.slice(0, 30);
    }
    """)
    print(f'\\nFound {len(info)} elements with white text:')
    for w in info:
        print(f'  {w["tag"]}: "{w["text"]}" color={w["color"]} bg={w["bg"]}')
        print(f'    classes: {w["classes"]}')

    page.screenshot(path='/tmp/orders-new-light.png', full_page=True)
    browser.close()
