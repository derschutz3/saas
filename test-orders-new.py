from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    page.add_init_script("localStorage.setItem('erp:theme', 'light');")
    page.goto('http://localhost:3100/login')
    page.wait_for_load_state('networkidle')
    page.click('button:has-text("Tenant Cliente")')
    page.wait_for_timeout(200)
    page.click('button:has-text("Autenticar")')
    page.wait_for_load_state('networkidle', timeout=15000)
    page.wait_for_timeout(1500)
    page.goto('http://localhost:3100/app/orders/new')
    page.wait_for_load_state('networkidle')
    page.wait_for_timeout(800)

    # Inspect problematic text
    info = page.evaluate("""
    () => {
      // Find all elements whose computed color is white/very light
      const all = document.querySelectorAll('h1, h2, h3, h4, p, span, div, input, textarea, label, button');
      const whites = [];
      for (const el of all) {
        const cs = getComputedStyle(el);
        const r = parseInt(cs.color.slice(4));
        if (r > 240 && el.offsetParent !== null) {
          const text = (el.innerText || el.placeholder || el.value || '').slice(0, 60);
          if (text) {
            whites.push({
              tag: el.tagName,
              classes: el.className.slice(0, 200),
              text,
              color: cs.color,
              bg: cs.backgroundColor,
            });
          }
        }
      }
      return whites.slice(0, 20);
    }
    """)
    print(f'Found {len(info)} elements with white-ish text in light theme:')
    for w in info:
        print(f'  {w["tag"]}: "{w["text"]}" color={w["color"]} bg={w["bg"]}')
        print(f'    classes: {w["classes"]}')

    # Also inspect the section title
    title = page.locator('h1, h2, h3').first
    if title.count():
        tt = title.evaluate("""
        (el) => {
          const cs = getComputedStyle(el);
          return { text: el.innerText, color: cs.color, classes: el.className, fontSize: cs.fontSize };
        }
        """)
        print(f'\\nFirst heading: {tt}')

    browser.close()
