import { PrimaryButton, ScreenLayout, ScreenHeader } from '../../components/ui'
import { VinylTurntable } from './CompleteScreen'

interface ReadyScreenProps {
  /** YouTube Music에서 찾은 곡 수 */
  count: number
  busy: boolean
  onBack: () => void
  onTransfer: () => void
}

// 검색은 끝났지만 이전을 접수하지 못한 작업을 다시 열었을 때 보여 준다.
export function ReadyScreen({ count, busy, onBack, onTransfer }: ReadyScreenProps) {
  return (
    <ScreenLayout onBack={onBack}>
      <ScreenHeader
        title={count > 0 ? '옮길 준비가 됐어요' : '옮길 수 있는 곡이 없어요'}
        subtitle={count > 0 ? `${count}곡을 비공개 목록으로 옮길게요.` : 'YouTube Music에서 같은 곡을 찾지 못했어요.'}
      />
      <div className="flex flex-1 items-center justify-center"><VinylTurntable /></div>
      {count > 0 && (
        <PrimaryButton disabled={busy} onClick={onTransfer}>
          <img src="/assets/icon-ytmusic.svg" alt="" className="size-5" />
          YouTube Music으로 옮기기
        </PrimaryButton>
      )}
    </ScreenLayout>
  )
}
