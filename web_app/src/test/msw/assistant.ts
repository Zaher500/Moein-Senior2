import { HttpResponse, http } from 'msw/http';
import type { ChatMessage, Conversation } from '../../features/assistant/api';
import { server } from './server';

export const chatId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** An in-memory ChatBot, shaped like AI_ChatBot_service. Install it with useAssistant(). */
export class AssistantDb {
  conversations: Array<Conversation & { messages: ChatMessage[] }> = [];
  sent: string[] = [];
  reads = 0;
  deleted: string[] = [];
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
  save(id: string, role: ChatMessage['role'], content: string, created_at = new Date().toISOString()): ChatMessage {
    const message = { message_id: `m${this.next++}`, role, content, created_at };
    this.find(id)?.messages.push(message);
    return message;
  }
  answer(id: string, question: string, text = `Answer to ${question}`, extra: object = {}) {
    const user_message = this.save(id, 'user', question);
    return HttpResponse.json({ user_message, assistant_message: this.save(id, 'assistant', text), ...extra }, { status: 201 });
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
      return db.find(id) ? db.onSend(id, content) : notFound();
    }),
  );
  return db;
}
