import { describe, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { extractAll, fetchPlaylistSongs, checkMelonSession } from './melonClient'
import { parsePlaylistSeqs, parseSongList } from './melonParser'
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
it('does not ask for another page once the declared number of songs is read', async () => {
 vi.mocked(fetch).mockResolvedValue(response('수록곡 <span class="cnt">(1)</span><tbody></tbody>'))
 vi.mocked(parseSongList).mockReturnValueOnce([song(1)])
 expect(await fetchPlaylistSongs('1')).toHaveLength(1)
 expect(fetch).toHaveBeenCalledTimes(1)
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

it('loads the Melon index without songs and later reads only the requested playlist', async () => {
 vi.mocked(fetch).mockResolvedValue(response('<tbody></tbody>'))
 vi.mocked(parsePlaylistSeqs).mockReturnValueOnce([{ seq: '1', title: '첫 목록' }, { seq: '2', title: '다음 목록' }])
 const { playlists } = await extractAll('123', { type: 'list' })
 expect(fetch).toHaveBeenCalledTimes(1)
 expect(parseSongList).not.toHaveBeenCalled()
 expect(playlists.map((p) => [p.seq, p.pendingSongs, p.songs.length])).toEqual([['1', {}, 0], ['2', {}, 0]])

 vi.mocked(fetch).mockClear()
 vi.mocked(parseSongList).mockReturnValueOnce([song(1)]).mockReturnValueOnce([])
 const detail = await extractAll('123', { type: 'songs', playlists: [playlists[1]] })
 expect(detail.playlists).toEqual([{ seq: '2', title: '다음 목록', songCount: 1, songs: [song(1)] }])
 expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).toEqual([
  '/mymusic/playlist/mymusicplaylistview_listSong.htm?plylstSeq=2',
  '/mymusic/playlist/mymusicplaylistview_listPagingSong.htm?plylstSeq=2&startIndex=51&pageSize=50',
 ])
})

describe('고른 목록의 곡을 읽을 때', () => {
 const playlists = ['1', '2'].map((seq) => ({ seq, title: seq, songCount: 0, songs: [], pendingSongs: {} }))
 it('읽지 못한 목록만 빼고 돌려준다', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(response('알 수 없는 화면')).mockResolvedValue(response('<tbody></tbody>'))
  vi.mocked(parseSongList).mockReturnValueOnce([]).mockReturnValueOnce([song(1)]).mockReturnValueOnce([])
  expect((await extractAll('123', { type: 'songs', playlists })).playlists.map((p) => p.seq)).toEqual(['2'])
 })
 it('로그인이 풀렸으면 멈춘다', async () => {
  vi.mocked(fetch).mockResolvedValue(response('<form id="login_form"></form>'))
  await expect(extractAll('123', { type: 'songs', playlists })).rejects.toThrow('NOT_LOGGED_IN')
 })
})
