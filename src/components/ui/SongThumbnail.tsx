import { useState } from 'react'
import { thumbnailUrl, type Item } from '../../service/client'
import { IconSong } from './Icons'

// 배경색은 표지를 받는 동안 자리가 비어 보이지 않게 한다.
const BOX = 'size-[34px] shrink-0 rounded-[4px] bg-[var(--color-bg-secondary)]'

/** 곡의 썸네일(앨범 표지). 원본 서비스의 표지를 받을 수 없으면 찾은 곡의 표지를, 그것도 없으면 기본 그림을 보여 준다. dim이면 옮길 수 없는 곡이라 흐리게 한다. */
export function SongThumbnail({ item, dim }: { item: Item; dim?: boolean }) {
  const box = `${BOX} ${dim ? 'opacity-40 grayscale' : ''}`
  const [failed, setFailed] = useState<string[]>([])
  const id = [item.thumbnail, item.fallbackThumbnail].find((each) => each && !failed.includes(each))
  if (!id) {
    return (
      <span aria-hidden="true" className={`${box} flex items-center justify-center [&>svg]:size-5`}>
        <IconSong />
      </span>
    )
  }
  return (
    <img
      key={id}
      src={thumbnailUrl(id)}
      alt=""
      loading="lazy"
      onError={() => setFailed((previous) => [...previous, id])}
      className={`${box} object-cover`}
    />
  )
}
