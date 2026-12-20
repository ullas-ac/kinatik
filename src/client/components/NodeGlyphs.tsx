import {
  BarChart3,
  Bot,
  Clock,
  Code2,
  Compass,
  FileText,
  FlaskConical,
  GitPullRequest,
  Hash,
  Layers,
  Mail,
  MessageSquare,
  Palette,
  Paperclip,
  PenTool,
  Plug,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  Webhook,
  Zap,
} from 'lucide-react';

export function NodeGlyph({ glyph, size = 20 }: { glyph: string; size?: number }) {
  switch (glyph) {
    case 'whatsapp':
      return <MessageSquare size={size} strokeWidth={1.75} className="text-emerald-400" />;
    case 'draft':
      return <Sparkles size={size} strokeWidth={1.75} className="text-violet-400" />;
    case 'qa':
      return <ShieldCheck size={size} strokeWidth={1.75} className="text-emerald-400" />;
    case 'coder':
      return <Code2 size={size} strokeWidth={1.75} className="text-sky-400" />;
    case 'tester':
      return <FlaskConical size={size} strokeWidth={1.75} className="text-emerald-400" />;
    case 'designer':
      return <Palette size={size} strokeWidth={1.75} className="text-pink-400" />;
    case 'reviewer':
      return <GitPullRequest size={size} strokeWidth={1.75} className="text-amber-400" />;
    case 'architect':
      return <Layers size={size} strokeWidth={1.75} className="text-violet-400" />;
    case 'researcher':
      return <Compass size={size} strokeWidth={1.75} className="text-cyan-400" />;
    case 'devops':
      return <Terminal size={size} strokeWidth={1.75} className="text-orange-400" />;
    case 'data':
      return <BarChart3 size={size} strokeWidth={1.75} className="text-teal-400" />;
    case 'security':
      return <ShieldAlert size={size} strokeWidth={1.75} className="text-rose-400" />;
    case 'writer':
      return <PenTool size={size} strokeWidth={1.75} className="text-indigo-400" />;
    case 'mcp':
      return <Plug size={size} strokeWidth={1.75} className="text-orange-400" />;
    case 'output':
      return <Send size={size} strokeWidth={1.75} className="text-cyan-400" />;
    case 'api':
      return <Webhook size={size} strokeWidth={1.75} className="text-sky-400" />;
    case 'schedule':
      return <Clock size={size} strokeWidth={1.75} className="text-amber-400" />;
    case 'skill':
      return <Zap size={size} strokeWidth={1.75} className="text-amber-400" />;
    case 'rule':
      return <ShieldAlert size={size} strokeWidth={1.75} className="text-emerald-400" />;
    case 'prompt':
      return <FileText size={size} strokeWidth={1.75} className="text-pink-400" />;
    case 'attachment':
      return <Paperclip size={size} strokeWidth={1.75} className="text-amber-400" />;
    case 'email':
      return <Mail size={size} strokeWidth={1.75} className="text-sky-400" />;
    case 'teams':
      return <Users size={size} strokeWidth={1.75} className="text-indigo-400" />;
    case 'slack':
      return <Hash size={size} strokeWidth={1.75} className="text-amber-400" />;
    case 'agent':
    default:
      return <Bot size={size} strokeWidth={1.75} className="text-indigo-400" />;
  }
}
