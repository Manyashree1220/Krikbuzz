export interface ChatMessageDTO {
  id: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export interface BroadcastChatEvent {
  type: 'chat';
  matchId: string;
  message: ChatMessageDTO;
}

export interface ChatBroadcaster {
  broadcastChat(event: BroadcastChatEvent): void;
}
