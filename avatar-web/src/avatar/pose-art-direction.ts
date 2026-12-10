import type { PoseReviewEntry } from './body-language'

export interface PoseArtDirectionBrief {
  meaning: string
  lineOfAction: string
  weightAndBalance: string
  handsAndElbows: string
  contact: string
  negativeSpace: string
}

// Review briefs, not bone-angle presets. They translate the approved posing
// principles into observable outcomes and deliberately contain no guessed FK.
export const POSE_ART_DIRECTION: Readonly<Record<PoseReviewEntry, PoseArtDirectionBrief>> = {
  soft_neutral: {
    meaning: 'Calm, available, and naturally at ease.', lineOfAction: 'A restrained asymmetric S-curve.',
    weightAndBalance: 'Balanced with unlocked knees and no residual A-pose.',
    handsAndElbows: 'Soft elbows; curved fingers; hands visible beside the torso.',
    contact: 'No required self-contact.', negativeSpace: 'Clear wedges between upper arms and waist.',
  },
  contrapposto_left: {
    meaning: 'Relaxed confidence on the left support leg.', lineOfAction: 'Pelvis and shoulders counter-pose around a mild S-curve.',
    weightAndBalance: 'Left leg supports; right knee and foot visibly relax.', handsAndElbows: 'Arms follow the counter-pose without mirroring.',
    contact: 'Feet remain grounded; no hand contact required.', negativeSpace: 'Different arm-to-torso spaces on each side.',
  },
  contrapposto_right: {
    meaning: 'Relaxed confidence on the right support leg.', lineOfAction: 'Pelvis and shoulders counter-pose around a mild S-curve.',
    weightAndBalance: 'Right leg supports; left knee and foot visibly relax.', handsAndElbows: 'Arms follow the counter-pose without mirroring.',
    contact: 'Feet remain grounded; no hand contact required.', negativeSpace: 'Different arm-to-torso spaces on each side.',
  },
  hands_clasped_front: {
    meaning: 'Calm, polite, and composed.', lineOfAction: 'Upright torso with a gentle forward arm arc.',
    weightAndBalance: 'Stable stance; shoulders stay down.', handsAndElbows: 'One light-cup hand receives the other; elbows remain separated.',
    contact: 'Hands meet at lower sternum or upper abdomen without interlaced-finger fakery.', negativeSpace: 'Both elbows read outside the torso silhouette.',
  },
  wrist_hold_front_left: {
    meaning: 'Quietly self-contained, with the left hand holding.', lineOfAction: 'Asymmetric arm loop supported by a subtle counter-lean.',
    weightAndBalance: 'Weight shift supports the holding side.', handsAndElbows: 'Left hand lightly cups the right wrist; wrists remain soft.',
    contact: 'Visible left-palm to right-wrist contact.', negativeSpace: 'Elbows and forearms remain distinguishable from the abdomen.',
  },
  wrist_hold_front_right: {
    meaning: 'Quietly self-contained, with the right hand holding.', lineOfAction: 'Asymmetric arm loop supported by a subtle counter-lean.',
    weightAndBalance: 'Weight shift supports the holding side.', handsAndElbows: 'Right hand lightly cups the left wrist; wrists remain soft.',
    contact: 'Visible right-palm to left-wrist contact.', negativeSpace: 'Elbows and forearms remain distinguishable from the abdomen.',
  },
  hands_behind_back: {
    meaning: 'Open, patient attention.', lineOfAction: 'Open chest over a stable, unforced stance.',
    weightAndBalance: 'Centered or lightly contrapposto; no backward fall.', handsAndElbows: 'Shoulders extend conservatively; elbows open without winging.',
    contact: 'Hands or wrists meet behind the lumbar region; near-contact fallback is explicit.', negativeSpace: 'Elbow silhouettes remain readable from off-axis views.',
  },
  hand_on_hip_left: {
    meaning: 'Relaxed assurance led by the left side.', lineOfAction: 'Left hip and elbow form one coherent external curve.',
    weightAndBalance: 'Support and torso attitude agree with the left hand.', handsAndElbows: 'Left palm follows the waist surface; right arm remains relaxed.',
    contact: 'Left palm visibly contacts lateral upper hip.', negativeSpace: 'Left elbow creates a clean triangular opening.',
  },
  hand_on_hip_right: {
    meaning: 'Relaxed assurance led by the right side.', lineOfAction: 'Right hip and elbow form one coherent external curve.',
    weightAndBalance: 'Support and torso attitude agree with the right hand.', handsAndElbows: 'Right palm follows the waist surface; left arm remains relaxed.',
    contact: 'Right palm visibly contacts lateral upper hip.', negativeSpace: 'Right elbow creates a clean triangular opening.',
  },
  hands_on_hips: {
    meaning: 'Brief, restrained confidence.', lineOfAction: 'Open chest and stable pelvis; not a rigid rectangle.',
    weightAndBalance: 'Grounded with unlocked knees and modest asymmetry.', handsAndElbows: 'Both palms follow the waist; elbows are wide but believable.',
    contact: 'Both palms contact lateral waist anchors.', negativeSpace: 'Two clean elbow openings without torso penetration.',
  },
  attentive_forward: {
    meaning: 'Engaged listening without bowing.', lineOfAction: 'Forward engagement begins at ankles and hips, not only the neck.',
    weightAndBalance: 'Knees stay unlocked and center of mass remains over the feet.', handsAndElbows: 'Soft-neutral or lightly clasped, never rigid.',
    contact: 'Optional safe clasp only.', negativeSpace: 'Shoulders and hands remain readable toward the interlocutor.',
  },
  head_scratch_left: {
    meaning: 'A brief puzzled or self-conscious fidget.', lineOfAction: 'Left elbow arcs outside the silhouette toward the temple.',
    weightAndBalance: 'Torso counterbalances the raised arm.', handsAndElbows: 'Curved scratch hand; elbow never collapses into the chest.',
    contact: 'Near-contact at left temple without entering the skull.', negativeSpace: 'Clear head–forearm opening.',
  },
  head_scratch_right: {
    meaning: 'A brief puzzled or self-conscious fidget.', lineOfAction: 'Right elbow arcs outside the silhouette toward the temple.',
    weightAndBalance: 'Torso counterbalances the raised arm.', handsAndElbows: 'Curved scratch hand; elbow never collapses into the chest.',
    contact: 'Near-contact at right temple without entering the skull.', negativeSpace: 'Clear head–forearm opening.',
  },
  chin_touch_left: {
    meaning: 'Reflective consideration.', lineOfAction: 'Left hand and tilted head converge into a readable thinking shape.',
    weightAndBalance: 'Upper-body adjustment remains supported over both feet.', handsAndElbows: 'Fingertips or knuckles approach chin; elbow stays visible.',
    contact: 'Safe left-hand near-contact at chin or jaw.', negativeSpace: 'Forearm remains distinct from neck and torso.',
  },
  chin_touch_right: {
    meaning: 'Reflective consideration.', lineOfAction: 'Right hand and tilted head converge into a readable thinking shape.',
    weightAndBalance: 'Upper-body adjustment remains supported over both feet.', handsAndElbows: 'Fingertips or knuckles approach chin; elbow stays visible.',
    contact: 'Safe right-hand near-contact at chin or jaw.', negativeSpace: 'Forearm remains distinct from neck and torso.',
  },
  sleeve_or_wrist_adjust_left: {
    meaning: 'One concise left-hand clothing or wrist adjustment.', lineOfAction: 'Left hand follows a short arc across the lower torso.',
    weightAndBalance: 'Torso stays quiet and balanced.', handsAndElbows: 'Left hand reaches right lower forearm; both elbows remain soft.',
    contact: 'One brief left-to-right wrist/forearm contact.', negativeSpace: 'Forearms remain separately readable.',
  },
  sleeve_or_wrist_adjust_right: {
    meaning: 'One concise right-hand clothing or wrist adjustment.', lineOfAction: 'Right hand follows a short arc across the lower torso.',
    weightAndBalance: 'Torso stays quiet and balanced.', handsAndElbows: 'Right hand reaches left lower forearm; both elbows remain soft.',
    contact: 'One brief right-to-left wrist/forearm contact.', negativeSpace: 'Forearms remain separately readable.',
  },
  shoulder_neck_release: {
    meaning: 'Brief physical release, not a repeated shrug.', lineOfAction: 'One shoulder rises and settles while neck and torso counter.',
    weightAndBalance: 'Lower body stays grounded.', handsAndElbows: 'Arms remain naturally relaxed.',
    contact: 'No required contact.', negativeSpace: 'Shoulder motion must not collapse the neck silhouette.',
  },
  greeting: {
    meaning: 'One welcoming acknowledgement.', lineOfAction: 'Torso supports a curved shoulder–elbow–wrist wave path.',
    weightAndBalance: 'Stable stance with restrained counterbalance.', handsAndElbows: 'Open readable palm; elbow outside silhouette; no wrist-only flap.',
    contact: 'No contact.', negativeSpace: 'Clear opening around the waving forearm.',
  },
  nod: {
    meaning: 'Restrained acknowledgement.', lineOfAction: 'Head motion flows into neck and upper chest.',
    weightAndBalance: 'Body remains grounded.', handsAndElbows: 'Hands retain the current accepted posture.',
    contact: 'No contact.', negativeSpace: 'Head remains distinct from shoulders.',
  },
  head_shake: {
    meaning: 'Restrained disagreement or correction.', lineOfAction: 'Conservative head yaw with subtle chest follow-through.',
    weightAndBalance: 'No whole-body wobble.', handsAndElbows: 'Hands retain the current accepted posture.',
    contact: 'No contact.', negativeSpace: 'Head and hair remain clear of shoulders.',
  },
  explain: {
    meaning: 'Offer information clearly, without flapping.', lineOfAction: 'Torso opens into one-hand or restrained bilateral arcs.',
    weightAndBalance: 'A small counter-shift supports the active arm.', handsAndElbows: 'Open palms, soft wrists, elbows separated from torso.',
    contact: 'No contact.', negativeSpace: 'Clear spaces between forearms, torso, and each other.',
  },
  emphasize: {
    meaning: 'One concise conversational beat.', lineOfAction: 'Preparation flows through torso, elbow, wrist, then settles.',
    weightAndBalance: 'Small grounded torso accent only.', handsAndElbows: 'Readable hand shape; no token-by-token repetition.',
    contact: 'No contact.', negativeSpace: 'Beat remains outside the torso silhouette.',
  },
  thinking: {
    meaning: 'One bounded reflective pose.', lineOfAction: 'Head tilt and upper-body curve lead toward a safe chin or temple contact.',
    weightAndBalance: 'Stance supports the raised arm without leaning out of balance.', handsAndElbows: 'Contact hand is shaped; opposite arm remains natural.',
    contact: 'Safe chin/temple contact when reachable; named torso/head fallback otherwise.', negativeSpace: 'Elbow and forearm create a readable thinking silhouette.',
  },
}
