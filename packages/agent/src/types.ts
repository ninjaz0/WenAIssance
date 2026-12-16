import type { Diagnostic, KbEntry, Op, Wenpu } from "@wenaissance/contracts";

export type ChatRequest = {
  model: "text" | "vision";
  messages: {
    role: "system" | "user" | "assistant";
    content: string;
  }[];
  response_format?: { type: "json_object" };
};

export type ChatResponse = {
  model?: string;
  choices: { message: { role?: "assistant"; content: string | null } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

export type AgentInput = {
  wenpu: Wenpu;
  instruction: string;
  kb?: KbEntry[];
  llm: (request: ChatRequest) => Promise<ChatResponse>;
  maxRounds?: number;
  onRound?: (round: RoundLog) => void;
  /** 在展开前返回拒绝原因时，本轮写入日志并立即回滚。 */
  beforeRender?: (candidate: Wenpu) => string | undefined;
};

export type RoundLog = {
  request: {
    model: ChatRequest["model"];
    wenpuId: string;
    instruction: string;
    kbIds: string[];
    rules: string[];
  };
  model: string;
  raw: string;
  ops: Op[];
  diagnostics: Diagnostic[];
  error?: string;
  usage?: ChatResponse["usage"];
  elapsedMs: number;
};

export type AgentLog = {
  rounds: RoundLog[];
} & ({ status: "passed" } | { status: "rolled_back"; reason: string });

export type AgentResult = {
  wenpu: Wenpu;
  ops: Op[];
  diagnostics: Diagnostic[];
  rounds: number;
  passedFirstTry: boolean;
  log: AgentLog;
};
