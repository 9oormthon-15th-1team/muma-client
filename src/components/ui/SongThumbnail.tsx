import { useState } from 'react'
import { thumbnailUrl } from '../../service/client'

/** 곡의 썸네일(앨범 표지). 썸네일이 없거나 불러오지 못하면 아무것도 그리지 않는다. */
export function SongThumbnail({ id }: { id?: string | null }) {
  const [failed, setFailed] = useState<string>()
  if (!id || failed === id) return null
  return (
    <img
      src={thumbnailUrl(id)}
      alt=""
      loading="lazy"
      onError={() => setFailed(id)}
      // amp-block은 화면 기록에서 이 그림을 뺀다. 표지만 봐도 어떤 곡인지 알 수 있다.
      className="amp-block size-[var(--spacing-32)] shrink-0 rounded-[4px] object-cover"
    />
  )
}
