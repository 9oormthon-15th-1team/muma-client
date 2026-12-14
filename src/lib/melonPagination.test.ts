import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { fetchPlaylistSongs, checkMelonSession } from './melonClient'
import { parseSongList } from './melonParser'
vi.mock('./melonParser', () => ({ parseSongList: vi.fn(), parsePlaylistSeqs: vi.fn(() => []) }))
beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); vi.mocked(parseSongList).mockReset() })
afterEach(() => vi.unstubAllGlobals())
const song = (n: number) => ({ songId: '123', trackNo: n, title: '곡', artist: '가수', album: '앨범' })
function response(text: string) { return { ok: true, url: 'https://www.melon.com/mymusic/list', text: async () => text } as Response }
it('collects over fifty tracks and preserves repeated songs as separate occurrences', async () => {
 vi.mocked(fetch).mockResolvedValue(response('<tbody></tbody>'))
 vi.mocked(parseSongList).mockReturnValueOnce(Array.from({ length: 50 }, (_, i) => song(i + 1))).mockReturnValueOnce([song(51), song(52)]).mockReturnValueOnce([])
 const songs = await fetchPlaylistSongs('1')
 expect(songs).toHaveLength(52)
 expect(songs[51].trackNo).toBe(52)
 expect(songs[0].songId).toBe(songs[51].songId)
})
it('stops repeated pages instead of looping or claiming completion', async () => {
 vi.mocked(fetch).mockResolvedValue(response('<tbody></tbody>'))
 vi.mocked(parseSongList).mockReturnValue([song(1)])
 await expect(fetchPlaylistSongs('1')).rejects.toThrow('REPEATED_SONG_PAGE')
})
it('treats unrecognized empty response as incomplete extraction', async () => {
 vi.mocked(fetch).mockResolvedValue(response('<html>maintenance</html>'))
 vi.mocked(parseSongList).mockReturnValueOnce([song(1)]).mockReturnValueOnce([])
 await expect(fetchPlaylistSongs('1')).rejects.toThrow('SONG_PAGE_UNRECOGNIZED')
})
it('reports expired server session despite remaining member cookie', async () => {
 vi.mocked(fetch).mockResolvedValue(response('<form id="login_form"></form>'))
 expect((await checkMelonSession('123')).status).toBe('LOGGED_OUT')
})
