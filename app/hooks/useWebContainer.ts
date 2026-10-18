import { useEffect, useState, useRef, useCallback } from "react";
import { WebContainer, WebContainerProcess } from "@webcontainer/api";
import "@xterm/xterm/css/xterm.css";
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';

type ShellInputWriter = WritableStreamDefaultWriter<string> | null;

// Only one WebContainer may exist per page, and a new one can boot only after the
// previous one is torn down. Each builder visit gets a fresh container (so files and
// dev servers from the previously opened project never leak in); boots and teardowns
// are queued so they never overlap, including React Strict Mode's mount/unmount/mount.
let queue: Promise<unknown> = Promise.resolve();

function acquireWebContainer(): Promise<WebContainer> {
    const booted = queue.then(() => WebContainer.boot());
    queue = booted.catch(() => {});
    return booted;
}

function releaseWebContainer(booted: Promise<WebContainer>) {
    queue = queue.then(() => booted.then((wc) => wc.teardown()).catch(() => {}));
}

export function useWebContainer() {
    const [webContainer, setWebContainer] = useState<WebContainer | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const terminalEl = useRef<HTMLDivElement>(null);
    const [inputWriter, setInputWriter] = useState<ShellInputWriter>(null);
    
    const shellProcessRef = useRef<WebContainerProcess | null>(null);
    const terminalRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);

    useEffect(() => {
        const booted = acquireWebContainer();
        let active = true;
        const unsubscribers: Array<() => void> = [];

        booted
            .then((wc) => {
                if (!active) return;
                unsubscribers.push(
                    wc.on('server-ready', (_port, url) => setPreviewUrl(url)),
                    wc.on('error', (error) => console.error("WebContainer Error:", error))
                );
                setWebContainer(wc);
            })
            .catch((error) => console.error("Failed to boot WebContainer:", error));

        return () => {
            active = false;
            unsubscribers.forEach((unsubscribe) => unsubscribe());
            shellProcessRef.current = null;
            releaseWebContainer(booted);
        };
    }, []);

    const setupTerminal = useCallback(async (): Promise<ShellInputWriter | null> => {
        if (!webContainer || !terminalEl.current) {
            return null;
        }

        if (terminalRef.current) {
            const oldResizeHandler = (terminalRef.current as any)._resizeHandler;
            if (oldResizeHandler) {
                window.removeEventListener('resize', oldResizeHandler);
            }
            terminalRef.current.dispose();
            terminalRef.current = null;
            fitAddonRef.current = null;
        }

        if (shellProcessRef.current) {
            shellProcessRef.current.kill();
            shellProcessRef.current = null;
        }

        terminalEl.current.innerHTML = '';

        const { Terminal } = await import('@xterm/xterm');
        const { FitAddon } = await import('@xterm/addon-fit');

        const terminal = new Terminal({
            convertEol: true,
            cursorBlink: true,
        });
        const fitAddon = new FitAddon();

        terminalRef.current = terminal;
        fitAddonRef.current = fitAddon;
        
        terminal.loadAddon(fitAddon);
        terminal.open(terminalEl.current);
        setTimeout(() => fitAddon.fit(), 100);

        const shellProcess = await webContainer.spawn("jsh", {
            terminal: {
                cols: terminal.cols,
                rows: terminal.rows,
            },
        });
        shellProcessRef.current = shellProcess;

        shellProcess.output.pipeTo(
            new WritableStream({
                write(data) {
                    terminal.write(data);
                },
            })
        );

        const writer = shellProcess.input.getWriter();
        setInputWriter(writer);

        terminal.onData((data: string) => {
            writer.write(data);
        });

        terminal.onResize((size: { cols: number; rows: number }) => {
            shellProcess.resize(size);
        });

        const handleResize = () => fitAddon.fit();
        window.addEventListener('resize', handleResize);
        (terminal as any)._resizeHandler = handleResize;

        shellProcess.exit.then(() => {
            shellProcessRef.current = null;
            setInputWriter(null);
            if (terminalRef.current) {
                terminalRef.current.write('\r\nShell process exited. \r\n');
            }
        }).catch(() => {
            // Rejects with "Process aborted" when the container is torn down on leaving the builder.
        });

        return writer;

    }, [webContainer]);

    useEffect(() => {
        if (webContainer) {
            setupTerminal();
        }
    }, [webContainer, setupTerminal]);

    const restartShellProcess = useCallback(async () => {
        const newWriter = await setupTerminal();
        return newWriter;
    }, [setupTerminal]);

    const refitTerminal = () => {
        fitAddonRef.current?.fit();
    };

    return { 
        webContainer, 
        terminalEl, 
        previewUrl, 
        inputWriter,
        refitTerminal, 
        restartShellProcess
    };
}