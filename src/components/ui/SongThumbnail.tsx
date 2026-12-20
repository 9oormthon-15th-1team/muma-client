import { useState } from 'react'
import { thumbnailUrl, type Item } from '../../service/client'
import { IconSong } from './Icons'

// 배경색은 표지를 받는 동안 자리가 비어 보이지 않게 한다.
const BOX = 'size-[34px] shrink-0 rounded-[4px] bg-[var(--color-bg-secondary)]'

/** 곡의 썸네일(앨범 표지). 원본 서비스의 표지를 받을 수 없으면 찾은 곡의 표지를, 그것도 없으면 기본 그림을 보여 준다. */
export function SongThumbnail({ item }: { item: Item }) {
  const [failed, setFailed] = useState<string[]>([])
  const id = [item.thumbnail, item.fallbackThumbnail].find((each) => each && !failed.includes(each))
  if (!id) {
    return (
      <span aria-hidden="true" className={`${BOX} flex items-center justify-center [&>svg]:size-5`}>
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
      // amp-block은 화면 기록에서 이 그림을 뺀다. 표지만 봐도 어떤 곡인지 알 수 있다.
      className={`amp-block ${BOX} object-cover`}
    />
  )
}
