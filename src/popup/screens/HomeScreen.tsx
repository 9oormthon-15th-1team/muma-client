import { PrimaryButton, ScreenLayout, ScreenHeader, IconPlaylist } from '../../components/ui'
import { VinylTurntable } from './CompleteScreen'
import type { SourcePlatform } from '../../lib/types'

interface HomeScreenProps {
  busy: boolean
  /** 이어서 볼 작업이나 선택 중인 목록이 있으면 전달한다 */
  onResume?: () => void
  /** YouTube를 연결하지 않았으면 전달한다. 목록을 고른 뒤에 막히지 않도록 가져오기 대신 연결부터 하게 한다 */
  onConnect?: () => void
  onExtract: (platform: SourcePlatform) => void
  onHistory: () => void
  onAccount: () => void
}

export function HomeScreen({ busy, onResume, onConnect, onExtract, onHistory, onAccount }: HomeScreenProps) {
  return (
    <ScreenLayout>
      <p className="m-0 shrink-0 text-logo text-[var(--color-brand-primary)]">muma</p>
      {onConnect ? (
        <ScreenHeader
          title="YouTube를 연결해 주세요"
          subtitle="내 계정에 플레이리스트를 만들 때 필요해요. Google 화면에서 YouTube 계정 관리 항목을 체크해 주세요."
        />
      ) : (
        <ScreenHeader title="내 플레이리스트를 옮겨볼까요?" subtitle="멜론과 지니에서 YouTube Music으로 옮겨드려요." />
      )}

      <div className="flex flex-1 items-center justify-center">
        <VinylTurntable />
      </div>

      <div className="flex w-full shrink-0 flex-col gap-[var(--spacing-12)]">
        {onResume && (
          <PrimaryButton variant="outline" disabled={busy} onClick={onResume}>
            진행하던 작업 이어보기
          </PrimaryButton>
        )}
        {onConnect ? (
          <PrimaryButton disabled={busy} onClick={onConnect}>
            {busy ? 'Google 연결 중' : 'YouTube 연결하기'}
          </PrimaryButton>
        ) : (
          <div className="flex gap-[var(--spacing-12)]">
            <div className="flex-1">
              <PrimaryButton disabled={busy} onClick={() => onExtract('MELON')}>
                멜론에서 가져오기
                <IconPlaylist />
              </PrimaryButton>
            </div>
            <div className="flex-1">
              <PrimaryButton disabled={busy} onClick={() => onExtract('GENIE')}>
                지니에서 가져오기
                <IconPlaylist />
              </PrimaryButton>
            </div>
          </div>
        )}
        <div className="flex gap-[var(--spacing-12)]">
          <div className="flex-1">
            <PrimaryButton variant="outline" disabled={busy} onClick={onHistory}>
              최근 내역
            </PrimaryButton>
          </div>
          <div className="flex-1">
            <PrimaryButton variant="outline" disabled={busy} onClick={onAccount}>
              계정 관리
            </PrimaryButton>
          </div>
        </div>
      </div>
    </ScreenLayout>
  )
}
