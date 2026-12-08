const utf8Bom = '\uFEFF'

export function csvDownloadResponse(csv: string, filename: string) {
  return new Response(utf8Bom + csv.replace(/^\uFEFF+/, ''), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  })
}
