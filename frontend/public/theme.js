// Apply the theme BEFORE the page is drawn, so dark-mode users never see a white flash.
// Dark is the default; "light" turns it off; "system" follows the device's setting.
// Keep in sync with src/hooks/useTheme.ts.
try {
  var choice = localStorage.getItem('templink:theme')
  var dark =
    choice === 'light' ? false
    : choice === 'system' ? !window.matchMedia || window.matchMedia('(prefers-color-scheme: dark)').matches
    : true
  if (dark) document.documentElement.classList.add('dark')
} catch {
  document.documentElement.classList.add('dark')
}
