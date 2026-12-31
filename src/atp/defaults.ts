// Starting questions, rubric and emails for a new cycle. Exec can change the rubric and questions in Setup until
// someone has applied or scored. Interview questions are deliberately absent: this repository is public, so exec type
// them in Setup and they are stored only in the database.
import type { Question, Rubric, Round } from './types';

// One prompt per scoring category, so readers know where to look and applicants know what counts.
export const DEFAULT_QUESTIONS: Question[] = [
  { id: 'experience', criterion: 'experience', maxWords: 150, required: true, label: 'Tell us about something you built, analyzed or led.', help: 'What was hard, what did you do yourself, and how did it turn out? It doesn\'t have to be finance.' },
  { id: 'pitch', criterion: 'passion', maxWords: 200, required: true, label: 'Pick a company you would buy or avoid. Why?', help: 'We care about your reasoning, not whether you turn out to be right.' },
  { id: 'commitment', criterion: 'commitment', maxWords: 100, required: true, label: 'What else is on your plate this quarter, and how will ATP fit?', help: 'List classes, jobs and other clubs with rough hours a week.' },
  { id: 'growth', criterion: 'growth', maxWords: 150, required: true, label: 'What do you want to be able to do after ATP that you can\'t do now?', help: 'Be specific. "Build a DCF without a template" beats "learn finance".' },
];

export const DEFAULT_RUBRIC: Rubric = {
  application: [
    { key: 'experience', label: 'Experience and skill', weight: 2, hint: 'Evidence they can do hard analytical work, judged against their class year.', anchors: [
      'No example, or nothing they did themselves.', 'Took part in something, but their own role is vague.', 'One clear example with a real personal contribution.', 'Owned something difficult and can explain the result.', 'Several strong examples. Rare for their year, with results you can check.'] },
    { key: 'passion', label: 'Passion for investing', weight: 2, hint: 'What they already do without being asked. Judge the thinking, not the vocabulary.', anchors: [
      'Generic interest. Could be about any club.', 'Says they follow markets but gives no specifics.', 'A real company and a basic reason to buy or avoid it.', 'A clear thesis with evidence and at least one risk.', 'An original view with numbers, risks and what would change their mind.'] },
    { key: 'commitment', label: 'Commitment to the club', weight: 1, hint: 'Will they show up every week and stay? Look at hours and past follow-through.', anchors: [
      'Schedule clearly can\'t fit ATP, or they didn\'t answer.', 'Heavily booked with no plan to make room.', 'Enough time, but little sign of sticking with things.', 'Has made room, and has stayed with past commitments.', 'Specific plan for the time and a record of staying and stepping up.'] },
    { key: 'growth', label: 'How much we can help', weight: 1, hint: 'The gap between where they are and where ATP can take them. A beginner can score 10.', anchors: [
      'Wants a résumé line, or already knows what ATP teaches.', 'Vague goals like "learn finance".', 'A reasonable goal that ATP partly covers.', 'Specific goals that match what we teach.', 'Exactly what ATP teaches, hard to get elsewhere, and they\'d use it right away.'] },
  ],
  technical: [
    { key: 'fundamentals', label: 'Finance fundamentals', weight: 1, hint: 'Ask everyone the same questions, in the same order.', anchors: [
      'Can\'t get started, even with hints.', 'Knows some terms, but not how they fit together.', 'Mostly right, with gaps when pushed.', 'Right and clear. Handles a follow-up.', 'Precise, explains the why, and catches the edge cases.'] },
    { key: 'reasoning', label: 'Working through a problem', weight: 1, hint: 'Give a problem they haven\'t seen. Score the process, not the final number.', anchors: [
      'Guesses or freezes.', 'Jumps to an answer with little structure.', 'Sensible steps, but needs prompting.', 'Structured, states assumptions, checks the answer.', 'Clear structure, spots the key driver, adapts when you change a number.'] },
    { key: 'pitch', label: 'Defending their pitch', weight: 1, hint: 'Use the company from their application.', anchors: [
      'Can\'t explain what they wrote.', 'Repeats the application with no depth.', 'Knows the story but not the numbers.', 'Knows the numbers and answers the main objection.', 'Changes their view sensibly when shown new evidence.'] },
  ],
  behavioral: [
    { key: 'followthrough', label: 'Follow-through', weight: 1, hint: 'Ask for a specific time, then what they did next.', anchors: [
      'No example, or blames others.', 'Vague example with no outcome.', 'One solid example of finishing something.', 'Stuck with something hard and took responsibility.', 'A pattern of it, with others relying on them.'] },
    { key: 'coachability', label: 'Coachability and teamwork', weight: 1, hint: 'Give one piece of real feedback in the interview and see what they do with it.', anchors: [
      'Defensive or dismissive.', 'Accepts feedback, but nothing changed.', 'Took feedback and adjusted.', 'Seeks feedback and makes teammates better.', 'Used your feedback in the room.'] },
    { key: 'fit', label: 'Reason for joining ATP', weight: 1, hint: 'Do they know what ATP is and want that? Not whether you would be friends.', anchors: [
      'Doesn\'t know what ATP is.', 'Wants the name on a résumé.', 'Reasonable, but could apply to any club.', 'Knows the program and has a clear reason.', 'Has talked to members, knows the trade-offs, and has a plan to contribute.'] },
  ],
};

export const BAND = (score: number) => Math.min(4, Math.floor((score - 1) / 2));
export const DEFAULT_KEEP: Record<Round, number> = { application: 0.4, technical: 0.65, behavioral: 1 }; // behavioral uses the class size

export type BatchKey = 'application-yes' | 'application-no' | 'technical-yes' | 'technical-no' | 'behavioral-yes' | 'behavioral-no';
export const BATCH_LABEL: Record<BatchKey, string> = {
  'application-yes': 'Invite to technical interview', 'application-no': 'Not moving past the application',
  'technical-yes': 'Invite to behavioral interview', 'technical-no': 'Not moving past the technical interview',
  'behavioral-yes': 'Offer a place in ATP', 'behavioral-no': 'Not offered a place',
};
const no = (stage: string, extra: string) => `Hi {first_name},\n\nThank you for ${stage}. We aren't able to offer you a place in this quarter's Analyst Training Program.\n\n${extra}\n\nUWIG Exec`;
export const DEFAULT_EMAILS: Record<BatchKey, { subject: string; body: string }> = {
  'application-yes': { subject: 'UWIG ATP: you\'re invited to a first-round interview', body: 'Hi {first_name},\n\nWe enjoyed your application to the Analyst Training Program and would like to interview you.\n\nThis round is technical and takes about 20 minutes. We\'ll cover finance basics, work through a problem together, and ask about the company you pitched. You don\'t need to memorize anything. We want to see how you think.\n\nPick a time here: {booking_link}\n\nReply to this email if none of the times work or if you need an accommodation.\n\nUWIG Exec' },
  'application-no': { subject: 'Your UWIG ATP application', body: no('applying to UWIG', 'We had far more applications than places, so this is not a judgment on whether you belong in investing. Our general meetings are open to everyone, and we hope you\'ll apply again.') },
  'technical-yes': { subject: 'UWIG ATP: final-round interview', body: 'Hi {first_name},\n\nNice work in your technical interview. We\'d like to invite you to the final round.\n\nThis one is a conversation about how you work, what you\'ve stuck with, and what you want from the program. It takes about 20 minutes.\n\nPick a time here: {booking_link}\n\nUWIG Exec' },
  'technical-no': { subject: 'Your UWIG ATP interview', body: no('interviewing with us', 'We know you put real time into preparing. If you\'d like feedback, reply to this email. We\'d be glad to see you apply again.') },
  'behavioral-yes': { subject: 'Welcome to the UWIG Analyst Training Program', body: 'Hi {first_name},\n\nCongratulations! We\'d love to have you in this quarter\'s Analyst Training Program.\n\nPlease reply to confirm your place. We\'ll follow up with the schedule and first meeting details.\n\nUWIG Exec' },
  'behavioral-no': { subject: 'Your UWIG ATP final round', body: no('making it all the way to our final round', 'This was a close decision, and you were one of a small group we seriously considered. If you\'d like feedback, reply to this email. We hope you\'ll apply again.') },
};
