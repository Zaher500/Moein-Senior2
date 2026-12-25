import { HttpResponse, http } from 'msw/http';
import type { Attachment, ChatMessage, Conversation, LectureName, Source } from '../../features/assistant/api';
import { server } from './server';

export const chatId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const fileId = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** An in-memory ChatBot, shaped like AI_ChatBot_service. Install it with useAssistant(). */
export class AssistantDb {
  conversations: Array<Conversation & { messages: ChatMessage[] }> = [];
  sent: string[] = [];
  reads = 0;
  deleted: string[] = [];
  attachments: Array<Attachment & { conversation: string }> = [];
  /** Names of the files the upload endpoint was sent, refused ones too (the backend counts those as well). */
  uploads: string[] = [];
  onUpload: (id: string, name: string) => Response | Promise<Response> = (id, name) => HttpResponse.json(this.attach(id, name), { status: 202 });
  /** What a look at a file being prepared finds; by default it is ready. */
  onLook: (file: Attachment) => void | Response = (file) => void (file.status = 'ready');
  /** The student's lectures, for the names endpoint. */
  lectures: LectureName[] = [];
  /** What the send endpoint does; the default saves both messages and answers. */
  onSend: (id: string, content: string) => Response | Promise<Response> = (id, content) => this.answer(id, content);
  private next = 1;

  add(title: string, texts: string[] = [], created_at = new Date(Date.now() - 600_000).toISOString()) {
    const conversation = { session_id: chatId(this.next++), title, created_at, messages: [] as ChatMessage[] };
    this.conversations.push(conversation);
    texts.forEach((text, i) => this.save(conversation.session_id, i % 2 ? 'assistant' : 'user', text, created_at));
    return conversation;
  }
  find = (id: string) => this.conversations.find((c) => c.session_id === id);
  attach(conversation: string, original_name: string): Attachment {
    const file = { conversation, attachment_id: fileId(this.next++), original_name, detected_type: 'application/pdf', size_bytes: 9, status: 'pending' as const, processing_step: 'queued' };
    this.attachments.push(file);
    return file;
  }
  save(id: string, role: ChatMessage['role'], content: string, created_at = new Date().toISOString()): ChatMessage {
    const message = { message_id: `m${this.next++}`, role, content, created_at };
    this.find(id)?.messages.push(message);
    return message;
  }
  answer(id: string, question: string, text = `Answer to ${question}`, extra: object = {}, sources?: Source[]) {
    const user_message = this.save(id, 'user', question);
    const assistant_message = Object.assign(this.save(id, 'assistant', text), sources && { sources });
    return HttpResponse.json({ user_message, assistant_message, ...extra }, { status: 201 });
  }
}

const notFound = () => HttpResponse.json({ detail: 'No ChatSession matches the given query.' }, { status: 404 });
const session = ({ session_id, title, created_at }: Conversation) => ({ session_id, title, created_at, updated_at: created_at });

export function useAssistant(): AssistantDb {
  const db = new AssistantDb();
  server.use(
    http.get('*/api/chat/sessions/', () => HttpResponse.json(db.conversations.map(session))),
    http.post('*/api/chat/sessions/create/', async ({ request }) => {
      const { title } = (await request.json()) as { title: string };
      return HttpResponse.json(session(db.add(title, [], new Date().toISOString())), { status: 201 });
    }),
    http.get('*/api/chat/sessions/:id/', ({ params }) => {
      db.reads += 1;
      const found = db.find(String(params.id));
      return found ? HttpResponse.json({ session: session(found), messages: [...found.messages] }) : notFound();
    }),
    http.delete('*/api/chat/sessions/:id/delete/', ({ params }) => {
      const id = String(params.id);
      if (!db.find(id)) return notFound();
      db.deleted.push(id);
      db.conversations = db.conversations.filter((c) => c.session_id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post('*/api/chat/sessions/:id/messages/send/', async ({ params, request }) => {
      const id = String(params.id);
      const { content } = (await request.json()) as { content: string };
      db.sent.push(content);
      if (!db.find(id)) return notFound();
      const blocking = db.attachments.filter((a) => a.conversation === id && (a.status === 'pending' || a.status === 'processing'));
      if (blocking.length > 0) return HttpResponse.json({ error: 'x', code: 'attachments_not_ready', attachment_ids: blocking.map((a) => a.attachment_id) }, { status: 409 });
      return db.onSend(id, content);
    }),
    http.post('*/api/chat/sessions/:id/attachments/upload/', async ({ params, request }) => {
      const id = String(params.id);
      // As text: MSW's formData() rejects jsdom's File objects.
      const name = /name="file"; filename="([^"]*)"/.exec(await request.text())?.[1] ?? '';
      db.uploads.push(name);
      return db.find(id) ? db.onUpload(id, name) : notFound();
    }),
    http.get('*/api/chat/sessions/:id/attachments/:file/', ({ params }) => {
      if (!db.find(String(params.id))) return notFound();
      const file = db.attachments.find((a) => a.attachment_id === params.file);
      if (!file) return HttpResponse.json({ detail: 'No ChatAttachment matches the given query.' }, { status: 404 });
      return db.onLook(file) ?? HttpResponse.json(file);
    }),
    http.get('*/api/lectures/names/', ({ request }) => {
      const ids = new URL(request.url).searchParams.get('ids')?.split(',') ?? [];
      return HttpResponse.json({ lectures: db.lectures.filter((l) => ids.includes(l.lecture_id)) });
    }),
  );
  return db;
}
