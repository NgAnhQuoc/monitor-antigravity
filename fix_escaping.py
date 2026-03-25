import os
import re

js_path = 'src/quotaPanel.js'
html_path = 'src/quotaPanel.html'

with open(js_path, 'r', encoding='utf-8') as f:
    code = f.read()

start_idx = code.find('<!DOCTYPE html>')
end_idx = code.find('</html>') + len('</html>')

if start_idx == -1 or end_idx == -1:
    print("Could not find HTML boundaries")
    exit(1)

html_content = code[start_idx:end_idx]

# Unescape \` to `
html_content = html_content.replace('\\`', '`')
# Unescape \$ to $ (if any)
html_content = html_content.replace('\\$', '$')

with open(html_path, 'w', encoding='utf-8') as f:
    f.write(html_content)
    
new_get_html = """function getHtml() {
  const fs = require('fs');
  const path = require('path');
  return fs.readFileSync(path.join(__dirname, 'quotaPanel.html'), 'utf8');
}"""

# Replace the getHtml function
func_start = code.rfind('function getHtml()', 0, start_idx)
func_end = code.find('}', end_idx) + 1

new_code = code[:func_start] + new_get_html + code[func_end:]

with open(js_path, 'w', encoding='utf-8') as f:
    f.write(new_code)

print("Fixed successfully!")
