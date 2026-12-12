"use client";

/**
 * Composer — 输入框 + 发送/停止按钮 + slash 命令/skill 自动补全。
 *
 * - 输入 "/" 作为首字符时弹出 slash 命令补全菜单
 * - 输入 "@<filter>"（空格或行首后跟 @）时弹出 skill 补全菜单
 *   特别地，/skills @ 是 codex CLI 的 skill 调用语法
 * - Up/Down 选择，Enter/Tab 确认，Escape 关闭
 * - /clear 等本地命令直接执行，其余作为 prompt 发送给 codex
 * - Enter 发送，Shift+Enter 换行
 * - 运行中按钮变为 Stop
 * - 有 resumeSessionId 时走 resume 分支
 * - 无 cwd 时禁用
 */

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { confirmSessionNavigation, isLiveStreamActive } from "@/hooks/stream-controller";
import { useExecStream } from "@/hooks/useExecStream";
import { useAttachmentDrafts } from "@/hooks/useAttachmentDrafts";
import { AttachmentPreview } from "./AttachmentPreview";
import { displayAttachments } from "@/lib/ui/attachments";
import { useShowcaseMode } from "@/components/showcase/showcase-context";
import { useConfig } from "@/hooks/useConfig";
import { useSkills } from "@/hooks/useSkills";
import { buildInputReceipt, pendingUserInputs, sendUserInput, sendFollowup } from "@/lib/ui/user-input";
import { useActiveSession } from "@/stores/active-session";
import { ArrowUp, Square, CornerDownLeft, History, Sparkles, Loader2, MessageSquarePlus, Plus } from "lucide-react";
import { SlashCommandMenu } from "./SlashCommandMenu";
import { SkillMenu } from "./SkillMenu";
import { ConfigPanel } from "@/components/config/ConfigPanel";
import {
  filterSlashCommands,
  type SlashCommand,
} from "@/lib/codex/slash-commands";
import { selectedServiceTier } from "@/lib/codex/service-tier";
import type { SkillInfo, SteerRequest } from "@/types/api";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export function Composer() {
  const { t } = useLanguage();
  const { prefs, config } = useConfig();
  const { run, abort, isRunning } = useExecStream();
  const { state, dispatch, dispatchEvent } = useActiveSession();
  // Keep unsent drafts scoped to the conversation (or new-session directory).
  const draftKey = state.resumeSessionId || `new:${prefs?.cwd ?? ""}`;
  const showcase = useShowcaseMode();
  const attachmentDraft = useAttachmentDrafts(draftKey);
  const { files, add, remove, clearSent, migrate, prepare } = attachmentDraft;
  const fileInput = useRef<HTMLInputElement>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const value = drafts[draftKey] ?? "";
  const setValue = useCallback((text: string) => {
    setDrafts(previous => ({ ...previous, [draftKey]: text }));
  }, [draftKey]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previousDraftKey = useRef(draftKey);
  useEffect(() => {
    const previous = previousDraftKey.current;
    previousDraftKey.current = draftKey;
    // A new thread gets its ID after launch. Keep a follow-up typed during startup.
    if (previous !== draftKey && previous.startsWith("new:") && state.status === "running" && !state.isReplay && state.threadId === state.resumeSessionId) {
      migrate(previous, draftKey);
      setDrafts(old => {
        if (!old[previous]) return old;
        return { ...old, [draftKey]: old[draftKey] ?? old[previous], [previous]: "" };
      });
    }
  }, [draftKey, state.status, state.isReplay, state.threadId, state.resumeSessionId, migrate]);

  // slash 命令菜单状态
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);

  // skill 菜单状态
  const [skillOpen, setSkillOpen] = useState(false);
  const [skillIndex, setSkillIndex] = useState(0);

  const running = isRunning || state.status === "running" || state.isReplayLoading;
  const disabled = !prefs?.cwd;
  const resumeId = state.resumeSessionId;
  const pending = useMemo(() => pendingUserInputs(state), [state]);
  const asyncQuestion = pending.length === 1 && pending[0].mode === "async" ? pending[0] : undefined;
  const control = state.liveControl;
  const canSteer = isRunning && !!control && pending.length === 0;
  const canReply = Boolean(asyncQuestion && !asyncQuestion.questions.some(q => q.isSecret));
  const liveSend = canSteer || canReply;
  const [sendingAnswer, setSendingAnswer] = useState(false);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const answerLock = useRef(false);
  const retryMessage = useRef<SteerRequest | null>(null);
  const canAttach = !showcase && !disabled && !state.isReplayLoading && !pending.length && !sendingAnswer;
  const latestDraft = useRef({ draftKey, controlId: control?.id, running, pending: pending.length, cwd: prefs?.cwd });
  latestDraft.current = { draftKey, controlId: control?.id, running, pending: pending.length, cwd: prefs?.cwd };
  const addFiles = (incoming: File[]) => {
    if (!incoming.length) return;
    if (!canAttach || answerLock.current) { setAnswerError(t("attachments.notAvailable")); return; }
    const error = add(incoming);
    setAnswerError(error || null);
    textareaRef.current?.focus();
  };
  const scopeId = control?.id ?? resumeId;
  const latestScope = useRef(scopeId);
  latestScope.current = scopeId;
  useEffect(() => setAnswerError(null), [asyncQuestion?.interactionId, scopeId]);

  // 从输入值中提取 slash 前缀（仅在首字符为 / 且未含空格时触发）
  const slashPrefix = useMemo(() => {
    if (!value.startsWith("/")) return null;
    // 遇到空格说明已进入参数输入阶段，关闭菜单
    const spaceIdx = value.indexOf(" ");
    if (spaceIdx !== -1) return null;
    return value;
  }, [value]);

  const filteredCommands = useMemo(
    () => (slashPrefix ? filterSlashCommands(slashPrefix) : []),
    [slashPrefix],
  );

  /**
   * skill @ 触发检测：输入末尾的 @<filter>（@ 前需为空格或行首）。
   *
   * 匹配场景：
   * - "/skills @nat" → filter = "nat"
   * - "使用 @nature-" → filter = "nature-"
   * - "@" → filter = ""（空过滤，显示全部）
   *
   * 不匹配：
   * - "email@test"（@ 前非空格）
   * - "/skills @" 后跟空格再输入其他文字（@<filter> 不在末尾）
   */
  const skillTrigger = useMemo(() => {
    const match = value.match(/(?:^|\s)@(\S*)$/);
    if (!match) return null;
    return { filter: match[1] };
  }, [value]);

  const { skills, isLoading: loadingSkills, error: skillsError } = useSkills(prefs?.cwd, !!skillTrigger && !running);

  const filteredSkills = useMemo(() => {
    if (!skillTrigger) return [];
    const filter = skillTrigger.filter.toLowerCase();
    if (!filter) return skills;
    return skills.filter((s) => s.name.toLowerCase().includes(filter));
  }, [skillTrigger, skills]);

  // slash 菜单开关跟随 prefix 与过滤结果
  useEffect(() => {
    if (slashPrefix && filteredCommands.length > 0) {
      setSlashOpen(true);
    } else {
      setSlashOpen(false);
    }
    // 前缀变化时重置选中项
    setSlashIndex(0);
  }, [slashPrefix, filteredCommands.length]);

  // skill 菜单开关跟随 trigger 与过滤结果
  useEffect(() => {
    if (skillTrigger && filteredSkills.length > 0) {
      setSkillOpen(true);
    } else {
      setSkillOpen(false);
    }
    setSkillIndex(0);
  }, [skillTrigger, filteredSkills.length]);

  // 自适应高度
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  /** 选中某个 slash 命令后的处理 */
  const handleSlashSelect = useCallback(
    (cmd: SlashCommand) => {
      setSlashOpen(false);

      // 本地执行命令
      if (cmd.execute === "local") {
        if (cmd.name === "/clear") {
          if (!confirmSessionNavigation()) return;
          dispatch({ type: "RESET" });
          dispatch({ type: "SET_RESUME", sessionId: null });
        }
        setValue("");
        textareaRef.current?.focus();
        return;
      }

      // prompt 命令：插入命令名 + 空格，光标定位到末尾，用户可追加参数
      setValue(`${cmd.name} `);
      textareaRef.current?.focus();
      // 将光标移到末尾
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    },
    [dispatch, setValue],
  );

  /** 选中某个 skill 后的处理：将末尾的 @<filter> 替换为 @<skill-name> */
  const handleSkillSelect = useCallback(
    (skill: SkillInfo) => {
      setSkillOpen(false);
      // 替换输入末尾的 @<filter> 为 @<skill-name> （带尾随空格）
      const newValue = value.replace(/@(\S*)$/, `@${skill.name} `);
      setValue(newValue);
      textareaRef.current?.focus();
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    },
    [value, setValue],
  );

  const send = useCallback(async () => {
    const prompt = value.trim();
    if ((!prompt && !files.length) || answerLock.current) return;
    if (asyncQuestion && canReply) {
      // Structured questions are text-only. Keep attached files for the next
      // ordinary message, rather than silently sending them as an answer.
      if (!prompt) return;
      answerLock.current = true;
      setSendingAnswer(true);
      setAnswerError(null);
      const body = { interactionId: asyncQuestion.interactionId, text: prompt };
      const receipt = buildInputReceipt(asyncQuestion, body);
      try {
        await sendUserInput(body);
        dispatchEvent({ type: "input.resolved", interactionId: asyncQuestion.interactionId, resolution: "answered", receipt });
        setDrafts(previous => previous[draftKey] === value ? { ...previous, [draftKey]: "" } : previous);
      } catch (error) {
        if (latestScope.current === scopeId) setAnswerError(error instanceof Error ? error.message : String(error));
      } finally { answerLock.current = false; setSendingAnswer(false); }
      return;
    }
    const steering = canSteer && !!control;
    if (!steering && (running || disabled || !prefs?.cwd || isLiveStreamActive())) return;
    if (files.length && showcase) return;
    const captured = files;
    answerLock.current = true;
    setSendingAnswer(true);
    setAnswerError(null);
    try {
      const refs = captured.length ? await prepare(captured) : [];
      const current = latestDraft.current;
      if (current.draftKey !== draftKey || current.pending ||
        (steering ? !current.running || current.controlId !== control!.id :
          current.running || current.cwd !== prefs?.cwd || isLiveStreamActive())) {
        throw new Error("The conversation changed during upload. Your draft has been kept.");
      }
      const attachmentIds = refs.length ? refs.map(ref => ref.id) : undefined;
      if (steering && control) {
        const previous = retryMessage.current;
        const same = previous?.controlId === control.id && previous.text === prompt &&
          JSON.stringify(previous.attachmentIds ?? []) === JSON.stringify(attachmentIds ?? []);
        const body: SteerRequest = same ? previous! : {
          controlId: control.id, messageId: crypto.randomUUID(), text: prompt, attachmentIds,
        };
        retryMessage.current = body;
        await sendFollowup(body);
        dispatch({ type: "FOLLOWUP_ACCEPTED", controlId: control.id, messageId: body.messageId, text: prompt, ...displayAttachments(refs), timestamp: new Date().toISOString() });
        retryMessage.current = null;
      } else if (prefs?.cwd) {
        void run({
          prompt, attachmentIds, cwd: prefs.cwd, model: prefs.model, effort: prefs.effort,
          serviceTier: selectedServiceTier(config?.models.find(m => m.value === (prefs.model ?? config.defaults.model)), prefs.serviceTier),
          sandbox: prefs.sandbox, approvalPolicy: prefs.approvalPolicy,
          collaborationMode: prefs.collaborationMode ?? "default",
          skipGitRepoCheck: true, resumeSessionId: resumeId ?? undefined,
        }, refs);
      }
      clearSent(draftKey, captured);
      setDrafts(previous => previous[draftKey] === value ? { ...previous, [draftKey]: "" } : previous);
    } catch (error) {
      if (latestDraft.current.draftKey === draftKey) setAnswerError(error instanceof Error ? error.message : String(error));
    } finally { answerLock.current = false; setSendingAnswer(false); }
  }, [value, files, running, disabled, prefs, config, run, resumeId, asyncQuestion, canReply, canSteer, control, dispatch, dispatchEvent, draftKey, scopeId, prepare, clearSent, showcase]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      // Live input is always literal; slash commands cannot reset a running task.
      if (running) {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
        return;
      }
      // skill 菜单打开时优先处理（与 slash 菜单互斥，不会同时打开）
      if (skillOpen && filteredSkills.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSkillIndex((i) => (i + 1) % filteredSkills.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSkillIndex(
            (i) => (i - 1 + filteredSkills.length) % filteredSkills.length,
          );
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          handleSkillSelect(filteredSkills[skillIndex]);
          return;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          handleSkillSelect(filteredSkills[skillIndex]);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSkillOpen(false);
          return;
        }
      }

      // slash 菜单打开时优先处理导航键
      if (slashOpen && filteredCommands.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashIndex((i) => (i + 1) % filteredCommands.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashIndex(
            (i) => (i - 1 + filteredCommands.length) % filteredCommands.length,
          );
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          handleSlashSelect(filteredCommands[slashIndex]);
          return;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const trimmed = value.trim();
          const exactMatch = filteredCommands.find((cmd) => cmd.name === trimmed);
          if (exactMatch) {
            if (exactMatch.execute === "local") {
              // 本地命令（如 /clear）：直接执行
              handleSlashSelect(exactMatch);
            } else if (!running && !disabled && prefs?.cwd) {
              // prompt 命令且当前可发送：直接发送，不再插入空格等待二次回车
              setSlashOpen(false);
              send();
            } else {
              // 无法发送（运行中/无 cwd）：退回到菜单选择，保留输入供用户后续操作
              handleSlashSelect(filteredCommands[slashIndex]);
            }
          } else {
            // 部分匹配：从菜单选择（插入命令名 + 空格）
            handleSlashSelect(filteredCommands[slashIndex]);
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSlashOpen(false);
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    },
    [
      asyncQuestion,
      skillOpen,
      filteredSkills,
      skillIndex,
      handleSkillSelect,
      slashOpen,
      filteredCommands,
      slashIndex,
      handleSlashSelect,
      send,
      value,
      running,
      disabled,
      prefs,
    ],
  );

  return (
    <div className="codex-composer-wrap px-4 pb-4 pt-2">
      <div className="mx-auto max-w-4xl">
        <div className="relative">
          {/* slash 命令补全菜单 */}
          {!running && slashOpen && filteredCommands.length > 0 && (
            <SlashCommandMenu
              commands={filteredCommands}
              selectedIndex={slashIndex}
              onSelect={handleSlashSelect}
              onHover={setSlashIndex}
            />
          )}

          {/* skill 补全菜单（/skills @ 触发） */}
          {!running && skillTrigger && (loadingSkills || skillsError) && <div className="absolute bottom-full left-0 right-0 mb-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--surface))] p-3 text-xs text-muted-foreground" role="status">{loadingSkills ? "Discovering skills…" : "Could not discover skills. Open Plugins & Skills to inspect the catalog."}</div>}
          {!running && skillOpen && filteredSkills.length > 0 && (
            <SkillMenu
              skills={filteredSkills}
              selectedIndex={skillIndex}
              onSelect={handleSkillSelect}
              onHover={setSkillIndex}
            />
          )}

          <div
            className={`codex-composer codex-effects flex flex-col gap-1 rounded-2xl border px-3 pt-3 pb-2 transition-colors ${
              disabled
                ? "border-[hsl(var(--overlay)/0.1)]"
                : "border-[hsl(var(--overlay)/0.12)] focus-within:border-[hsl(var(--overlay)/0.27)]"
            }` + (draggingFiles ? " composer-file-drop-active" : "")}
            onDragOver={event => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault(); event.dataTransfer.dropEffect = canAttach ? "copy" : "none";
              if (canAttach) setDraggingFiles(true);
            }}
            onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDraggingFiles(false); }}
            onDrop={event => {
              if (!event.dataTransfer.files.length && !event.dataTransfer.types.includes("Files")) return;
              event.preventDefault(); setDraggingFiles(false); addFiles(Array.from(event.dataTransfer.files));
            }}
          >
            <input ref={fileInput} type="file" multiple hidden aria-label={t("attachments.add")} onChange={event => {
              addFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
            }}/>
            {files.length > 0 && <div className="composer-attachments" aria-label={t("attachments.selected")}>
              {files.map(attachment => <AttachmentPreview key={attachment.id} attachment={attachment} disabled={sendingAnswer} onRemove={remove}/>)}
            </div>}
            {draggingFiles && <div className="composer-drop-hint">{t("attachments.drop")}</div>}
            <textarea
              ref={textareaRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={event => {
                const pasted = Array.from(event.clipboardData.files);
                const incoming = pasted.length ? pasted : Array.from(event.clipboardData.items)
                  .filter(item => item.kind === "file").map(item => item.getAsFile()).filter((file): file is File => !!file);
                if (!incoming.length) return;
                event.preventDefault();
                addFiles(incoming);
              }}
              aria-label={liveSend ? "Follow-up message" : "Message Codex"}
              disabled={sendingAnswer || state.isReplayLoading || (running ? pending.length > 0 && !canReply : disabled)}
              rows={1}
              placeholder={
                state.isReplayLoading ? "Loading conversation history…" :
                canReply ? t("question.placeholder") :
                running ? pending.length ? "Answer the question card above…" : canSteer ? "Add a follow-up message…" : "Codex is starting. You can prepare a follow-up…" : disabled
                  ? t("composer.setCwd")
                  : resumeId
                    ? t("composer.continue")
                    : t("composer.ask")
              }
              className="w-full resize-none bg-transparent text-base text-foreground placeholder:text-[hsl(var(--muted-foreground))] outline-none disabled:cursor-not-allowed"
              style={{ minHeight: "50px", maxHeight: "200px" }}
            />

            {sendingAnswer && files.length > 0 && !canReply && <div className="composer-live-hint" role="status"><Loader2 size={13} className="animate-spin"/>{t("attachments.uploading")}</div>}
            {canReply && files.length > 0 && <div className="composer-live-hint">{t("attachments.answerFirst")}</div>}
            {running && !state.isReplayLoading && <div className="composer-live-hint" role="status">
              {liveSend ? <MessageSquarePlus size={13}/> : <Loader2 className="animate-spin" size={13}/>}
              {sendingAnswer ? "Sending…" : canReply ? "Your reply continues the current task." : canSteer ? "Follow-up messages steer the current task." : pending.length ? "Respond using the question card." : "Waiting for the active turn to start."}
            </div>}
            <div className="composer-toolbar flex min-w-0 items-end gap-2">
              <button type="button" className="composer-attach-button focus-ring" title={t("attachments.add")} aria-label={t("attachments.add")} disabled={!canAttach} onClick={() => fileInput.current?.click()}><Plus size={19}/></button>
              <div className="min-w-0 flex-1"><ConfigPanel /></div>
            {running ? (
              <button
                onClick={abort}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[hsl(var(--danger)/0.4)] bg-[hsl(var(--danger)/0.1)] text-[hsl(var(--danger))] hover:bg-[hsl(var(--danger)/0.2)] transition-colors focus-ring"
                title={t("common.stop")}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : null}
            {!state.isReplayLoading && (
              <button
                onClick={send}
                disabled={(!value.trim() && (canReply || !files.length)) || sendingAnswer || (running ? !liveSend : disabled)}
                className="codex-send inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed focus-ring"
                title={canReply ? t("question.sendAnswer") : running ? "Send follow-up (Enter)" : "Send (Enter)"}
                aria-label={canReply ? t("question.sendAnswer") : running ? "Send follow-up (Enter)" : "Send (Enter)"}
              >
                {sendingAnswer ? <Loader2 className="h-4 w-4 animate-spin"/> : <ArrowUp className="h-4 w-4" />}
              </button>
            )}
            </div>
          </div>
          {answerError && <p role="alert" className="px-2 pt-2 text-xs text-[hsl(var(--danger))]">{answerError}</p>}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="inline-flex h-6 items-center gap-1.5 rounded-full px-1 text-[11px] text-[hsl(var(--muted-foreground))]">
            {resumeId ? (
              <>
                <History className="h-3 w-3 text-[hsl(var(--primary))]" />
                {t("composer.continuing")}
                <span className="text-foreground/65">{resumeId.slice(0, 8)}</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3 w-3 text-[hsl(var(--primary))]" />
                {t("composer.new")}
              </>
            )}
          </span>
          <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[10px] text-[hsl(var(--muted-foreground))]">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[hsl(var(--overlay)/0.1)] bg-[hsl(var(--surface-2))] px-1.5 py-0.5 font-mono text-[9px] text-foreground/70">Enter</kbd>
              {t("composer.send")}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[hsl(var(--overlay)/0.1)] bg-[hsl(var(--surface-2))] px-1.5 py-0.5 font-mono text-[9px] text-foreground/70">Shift</kbd>
              <CornerDownLeft className="h-3 w-3" />
              {t("composer.newline")}
            </span>
            {!running && (slashOpen || skillOpen) && (
              <span className="font-mono">{t("composer.selectHint")}</span>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
