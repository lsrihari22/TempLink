export function pageTitle(pathname: string): string {
  const path = pathname.replace(/^\/+|\/+$/g, '')
  if (path === '') return 'TempLink - temporary file sharing'
  if (path === 'admin') return 'Admin · TempLink'
  if (path === 'terms') return 'Terms & privacy · TempLink'
  return path.includes('/') ? 'Page not found · TempLink' : 'Download files · TempLink'
}
