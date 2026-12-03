'use strict';
/**
 * intake-event.js — 메신저·카톡 수신 글을 이벤트 버스(unified_events)로 바로 내보낸다.
 *   목적: 업무보조 작업자가 /api/events/subscribe(SSE)로 새 글을 1분 안에 받게 한다(폴링 60초 어댑터를 거치지 않음).
 *   원문 글은 싣지 않는다. 글 위치(채널·방·ID·시각)만 싣고, 작업자는 /api/messenger/messages·/api/kakao/messages 로 읽는다.
 *   버스가 아직 안 켜졌거나 저장이 실패해도 수신(import) 응답에는 영향이 없다.
 */
const KIND = { messenger: 'messenger.message', kakao: 'kakao.message' };

function createIntakePublisher(eventBus, { warn = console.warn, warnEveryMs = 60000 } = {}) {
  let lastWarn = 0;
  return function onImported(kind, ref) {
    const type = KIND[kind];
    if (!type || !eventBus || typeof eventBus.publish !== 'function') return;
    const data = {
      channel: ref.channel || (kind === 'kakao' ? 'kakao' : ''),
      chatroom: ref.chatroom || '',
      message_id: ref.message_id ?? null,
      direction: ref.direction || null,
      message_type: ref.message_type || 'text',
      created_at: ref.created_at || null,
    };
    Promise.resolve()
      .then(() => eventBus.publish({ type, source: 'orbit', timestamp: new Date().toISOString(), data }))
      .catch(err => {
        const now = Date.now();
        if (now - lastWarn >= warnEveryMs) { lastWarn = now; warn(`[IntakeEvent] 버스 발행 실패(수신은 정상): ${err.message}`); }
      });
  };
}

module.exports = { createIntakePublisher, KIND };
