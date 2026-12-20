import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  extractAllFromGenie,
  fetchGenieSongDuration,
  isGenieLoggedIn,
  parseGenieDurationSeconds,
  parseGeniePlaylists,
  parseGenieSongDetailDuration,
  parseGenieSongs,
} from './genieClient'

// 실제 /myMusic/myMusicPlayList 응답에서 줄인 구조
const playlistPage = (items: { seq: string; title: string; count: number }[]) => `
<div class="wrap_md_playlist music-list-wrap">
 <div class="tit-box"><h3>전체</h3><span class="article">(<strong>${items.length}</strong>)</span></div>
 <ul class="md_playlist">
 ${items.map((it) => `<li>
  <div class="item_cover"><a href="/myMusic/myfolder?mxnm=${it.seq}" class="cover"><img alt="${it.title}"></a></div>
  <div class="item_info">
   <div class="title"><a href="/myMusic/myfolder?mxnm=${it.seq}"> ${it.title} </a></div>
   <div class="artist"> ela*** </div>
   <ul class="status"><li class="num"><i class="icon"></i>${it.count}곡</li><li class="date">2026.12.15</li></ul>
  </div></li>`).join('')}
 </ul>
</div>`

// 실제 /myMusic/myfolder?mxnm= 응답의 곡 행에서 줄인 구조
const songRow = (id: string, title: string, artist = 'groovy cat', album = '1994') => `
<tr class="list" songid="${id}" songmasid="1104065554" songpath="W" songflag="1">
 <td class="check"><input type="checkbox" class="select-check" title=" ${title} "></td>
 <td class="number" list-role="번호">1 </td>
 <td class="info">
  <a href="#" class="title ellipsis" title="${title}" onclick="fnPlaySong('${id};','1'); return false;"> ${title}</a>
  <a href="#" class="artist ellipsis" onclick="fnViewArtist(83152168); return false;">${artist}</a>
  <i class="bar">|</i>
  <a href="#" class="albumtitle ellipsis" onclick="fnViewAlbumLayer(88589537); return false;">${album}</a>
 </td>
</tr>`
const songPage = (rows: string[]) => `<table><tbody>${rows.join('')}</tbody></table>`
const homePage = '<div class="wrap"><button>로그인/회원가입</button></div>'

describe('지니 페이지 읽기', () => {
  it('플레이리스트 영역이 있어야 로그인한 것으로 본다', () => {
    expect(isGenieLoggedIn(playlistPage([]))).toBe(true)
    expect(isGenieLoggedIn(homePage)).toBe(false)
  })

  it('플레이리스트의 ID, 제목, 곡 수를 읽는다', () => {
    expect(parseGeniePlaylists(playlistPage([{ seq: '56590944', title: '가요&nbsp;100', count: 30 }])))
      .toEqual([{ seq: '56590944', title: '가요 100', songCount: 30 }])
  })

  it('곡 행에서 곡 ID, 제목, 가수, 앨범을 읽는다', () => {
    expect(parseGenieSongs(songPage([songRow('118280464', '별이 뜨면')]))).toEqual([{
      songId: '118280464', trackNo: 1, title: '별이 뜨면', artist: 'groovy cat', album: '1994', artistIds: '83152168', albumId: '88589537',
    }])
  })

  it('앨범 표지가 있으면 주소를 완성해 읽고, 표지가 아닌 주소는 버린다', () => {
    const cover = (src: string) => parseGenieSongs(songPage([songRow('1', '곡').replace('<td class="info">', `<td><a href="#" class="cover"><img src="${src}"></a></td><td class="info">`)]))[0].coverUrl
    const url = 'https://image.genie.co.kr/Y/IMAGE/IMG_ALBUM/080/921/195/80921195_1_600x600.JPG'
    expect(cover('/Y/IMAGE/IMG_ALBUM/080/921/195/80921195_1_600x600.JPG')).toBe(url)
    expect(cover('//image.genie.co.kr/Y/IMAGE/IMG_ALBUM/080/921/195/80921195_1_600x600.JPG?v=1')).toBe(url)
    expect(cover('/imageg/web/common/blank_140.gif')).toBeUndefined()
    expect(cover('https://example.com/Y/IMAGE/IMG_ALBUM/a.JPG')).toBeUndefined()
  })

  it('제목 링크 안의 19금·TITLE 표시는 제목에서 뺀다', () => {
    // 실제 지니 페이지의 표시 구조
    const marks = '<span class="icon icon-title">TITLE</span> <span class="icon icon-19">19<span class="hide">금</span></span> <span class="t_point"></span>'
    const row = songRow('118274277', 'No More Flex').replace('> No More Flex</a>', `>${marks} No More Flex</a>`)
    const [song] = parseGenieSongs(songPage([row]))
    expect(song.title).toBe('No More Flex')
  })

  it('곡 상세 페이지(.info-data li)에서 재생시간을 초 단위로 읽는다', () => {
    const songInfoHtml = `
      <ul class="info-data">
        <li><span class="name"><img src="/imageg/web/detail/txt_4.png" alt="장르" /></span><span class="value">가요 / R&amp;B/소울</span></li>
        <li><span class="name"><img src="/imageg/web/detail/txt_8.png" alt="재생시간" /></span><span class="value">03:11</span></li>
      </ul>`
    expect(parseGenieDurationSeconds('03:11')).toBe(191)
    expect(parseGenieDurationSeconds('1:02:10')).toBe(3730)
    expect(parseGenieDurationSeconds('00:00')).toBeUndefined()
    expect(parseGenieSongDetailDuration(songInfoHtml)).toBe(191)
    expect(parseGenieSongDetailDuration('<div></div>')).toBeUndefined()
  })
})

describe('지니에서 모두 가져오기', () => {
  let pages: Record<string, string>

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 })
    pages = {}
    vi.stubGlobal('fetch', vi.fn(async (path: string) => ({ ok: true, status: 200, text: async () => pages[path] ?? songPage([]) })))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('로그인하지 않았으면 NOT_LOGGED_IN으로 멈춘다', async () => {
    pages['/myMusic/myMusicPlayList'] = homePage
    await expect(extractAllFromGenie()).rejects.toThrow('NOT_LOGGED_IN')
  })

  it('목록과 곡을 나눠 읽고 요청한 목록의 곡만 가져온다', async () => {
    pages['/myMusic/myMusicPlayList'] = playlistPage([
      { seq: '7', title: '선택할 목록', count: 1 },
      { seq: '8', title: '다른 목록', count: 20 },
    ])
    pages['/myMusic/myfolder?mxnm=7&pg=1'] = songPage([songRow('1', '첫 곡')])
    const { playlists } = await extractAllFromGenie({ type: 'list' })
    expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).toEqual([
      '/myMusic/myMusicPlayList', '/myMusic/myMusicPlayList?pg=2',
    ])
    expect(playlists.map((p) => [p.seq, p.pendingSongs?.expectedCount, p.songs.length])).toEqual([
      ['7', 1, 0], ['8', 20, 0],
    ])

    vi.mocked(fetch).mockClear()
    const detail = await extractAllFromGenie({ type: 'songs', playlists: [playlists[0]] })
    expect(detail.playlists[0]).toMatchObject({ seq: '7', songCount: 1, songs: [{ songId: '1', trackNo: 1 }] })
    expect(detail.playlists[0].pendingSongs).toBeUndefined()
    expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).toEqual([
      '/myMusic/myfolder?mxnm=7&pg=1', '/myMusic/myfolder?mxnm=7&pg=2',
    ])
  })

  it('곡 페이지를 빈 페이지가 나올 때까지 넘겨 지니 목록으로 돌려준다', async () => {
    pages['/myMusic/myMusicPlayList'] = playlistPage([{ seq: '7', title: '목록', count: 3 }])
    pages['/myMusic/myfolder?mxnm=7&pg=1'] = songPage([songRow('1', '첫 곡'), songRow('2', '둘째 곡')])
    pages['/myMusic/myfolder?mxnm=7&pg=2'] = songPage([songRow('1', '첫 곡')])
    const result = await extractAllFromGenie()
    expect(result.playlists).toHaveLength(1)
    expect(result.playlists[0]).toMatchObject({ seq: '7', title: '목록', songCount: 3, platform: 'GENIE' })
    expect(result.playlists[0].songs.map((s) => [s.songId, s.trackNo])).toEqual([['1', 1], ['2', 2], ['1', 3]])
  })

  it('같은 페이지가 되풀이되면 멈추고, 곡 수가 맞지 않으면 실패한다', async () => {
    pages['/myMusic/myMusicPlayList'] = playlistPage([{ seq: '7', title: '목록', count: 5 }])
    for (let page = 1; page < 5; page++) pages[`/myMusic/myfolder?mxnm=7&pg=${page}`] = songPage([songRow('1', '첫 곡')])
    await expect(extractAllFromGenie()).rejects.toThrow('SONG_COUNT_MISMATCH')
  })

  it('고른 목록 중 곡 수가 맞지 않는 목록만 빼고 돌려준다', async () => {
    pages['/myMusic/myfolder?mxnm=7&pg=1'] = songPage([songRow('1', '첫 곡')])
    pages['/myMusic/myfolder?mxnm=8&pg=1'] = songPage([songRow('2', '둘째 곡')])
    const pending = (seq: string, expectedCount: number) => ({ seq, title: seq, songCount: 0, songs: [], pendingSongs: { expectedCount } })
    const { playlists } = await extractAllFromGenie({ type: 'songs', playlists: [pending('7', 2), pending('8', 1)] })
    expect(playlists.map((p) => p.seq)).toEqual(['8'])
  })

  it('플레이리스트가 하나도 없으면 PLAYLIST_LIST_EMPTY로 멈춘다', async () => {
    pages['/myMusic/myMusicPlayList'] = playlistPage([])
    await expect(extractAllFromGenie()).rejects.toThrow('PLAYLIST_LIST_EMPTY')
  })

  it('곡 상세 페이지 요청으로 재생시간(초)을 조회하고 실패 시 undefined를 돌려준다', async () => {
    pages['/detail/songInfo?xgnm=118286330'] = `
      <ul class="info-data">
        <li><span class="name"><img src="/imageg/web/detail/txt_8.png" alt="재생시간" /></span><span class="value">03:11</span></li>
      </ul>`
    await expect(fetchGenieSongDuration('118286330')).resolves.toBe(191)
    await expect(fetchGenieSongDuration('999')).resolves.toBeUndefined()
  })
})
