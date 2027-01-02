'use client'
// =============================================================================
//  PreviewPublishControls.js — the Publish affordance on the draft-preview page.
//
//  The preview page used to send an UNPAID draft off to the editor to pay ("Pay
//  & publish in editor"), so clicking publish bounced you into the edit screen.
//  Instead, pay-and-publish happens right here: reuse the SAME PublishPaywallModal
//  the editor uses (so all the tested pay/verify/settle logic is shared, not
//  copied), and once the fee is confirmed — verify-publish-payment has already
//  flipped publish_paid — submit the publish action, which takes the author
//  straight to their live article.
// =============================================================================

import { useRef, useState } from 'react'
import PublishPaywallModal from '@/components/dashboard/PublishPaywallModal'
import TopicSelect from '@/components/TopicSelect'
import { publishDraftPost } from '@/app/dashboard/preview/[id]/actions'
import { forgetRail } from '@/lib/articleRailMemory'
import { isTopic } from '@/lib/topics'

export default function PreviewPublishControls({ postId, publishPaid, topic: savedTopic = null }) {
  const [topic, setTopic] = useState(savedTopic ?? '')
  const [topicMissing, setTopicMissing] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [publishing, setPublishing] = useState(false)
  // A tiny native form carrying the postId and topic. Submitting it invokes the
  // publishDraftPost server action, which publishes and redirects to the article
  // — so both the already-paid path and the just-paid path share one exit.
  const formRef = useRef(null)

  const submitPublish = () => {
    setPublishing(true)
    forgetRail() // so the front page beside the live article lists it
    formRef.current?.requestSubmit()
  }

  const onPublishClick = () => {
    if (publishing) return
    if (!isTopic(topic)) {
      setTopicMissing(true)
      return
    }
    // Already paid (e.g. a payment that landed but never finished publishing):
    // publish straight away. Otherwise collect the one-time fee first.
    if (publishPaid) submitPublish()
    else setShowModal(true)
  }

  return (
    <div className="preview-publish">
      <form ref={formRef} action={publishDraftPost}>
        <input type="hidden" name="postId" value={postId} />
        <label className="preview-topic">
          Topic
          <TopicSelect
            name="topic"
            value={topic}
            onChange={(t) => {
              setTopic(t)
              setTopicMissing(false)
            }}
          />
        </label>
      </form>
      <button
        type="button"
        className="publishbtn"
        onClick={onPublishClick}
        disabled={publishing}
      >
        {publishing ? 'Publishing…' : publishPaid ? 'Publish' : 'Pay & publish'}
      </button>

      {topicMissing ? (
        <p className="preview-topic-missing" role="alert">
          Choose a topic first.
        </p>
      ) : null}

      <PublishPaywallModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        postId={postId}
        // The fee is verified (publish_paid set) before this fires, so the publish
        // action will pass its paid-gate and send the author to the live article.
        onPaymentConfirmed={() => {
          setShowModal(false)
          submitPublish()
        }}
      />
    </div>
  )
}
