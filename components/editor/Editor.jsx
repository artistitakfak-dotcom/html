"use client";

import React, { useState, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { 
  PanelLeftClose, 
  PanelLeftOpen,
  Maximize2,
  FileCode2,
  Eye,
  Sparkles
} from 'lucide-react';
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import CodeEditor from '@/components/editor/CodeEditor';
import PreviewPanel from '@/components/editor/PreviewPanel';
import NewsletterPreview from '@/components/editor/NewsletterPreview';
import { cleanHtml, formatNewsletterHtml } from "@/lib/cleanHtml";
import { printNewsletterPdf } from '@/lib/newsletterPdf';
import { downloadHtmlExport } from "@/lib/htmlExport.mjs";

const defaultHtml = `<h2>Welcome To The HTML Editor!</h2>

<p style="font-size: 14px;">You can <strong style="background-color: #317399; padding: 0 5px; color: #fff;">type your text</strong> directly in the editor or paste it from a Word Doc, PDF, Excel etc.</p>

<p style="font-size: 14px;">The <strong>visual editor</strong> on the right and the <strong>source editor</strong> on the left are linked together and the changes are reflected in the other one as you type!</p>

<table style="border-collapse: collapse; width: auto; background-color: #ffffff;">
  <tr>
    <td style="border: 1px solid #d1d5db; padding: 8px; min-width: 80px;"><strong>Name</strong></td>
    <td style="border: 1px solid #d1d5db; padding: 8px; min-width: 100px;"><strong>City</strong></td>
    <td style="border: 1px solid #d1d5db; padding: 8px; min-width: 60px;"><strong>Age</strong></td>
  </tr>
  <tr>
    <td style="border: 1px solid #d1d5db; padding: 8px;">John</td>
    <td style="border: 1px solid #d1d5db; padding: 8px;">Chicago</td>
    <td style="border: 1px solid #d1d5db; padding: 8px;">23</td>
  </tr>
  <tr>
    <td style="border: 1px solid #d1d5db; padding: 8px; background-color: #fef3c7;">Lucy</td>
    <td style="border: 1px solid #d1d5db; padding: 8px; background-color: #fef3c7;">Wisconsin</td>
    <td style="border: 1px solid #d1d5db; padding: 8px; background-color: #fef3c7; color: #dc2626;">19</td>
  </tr>
  <tr>
    <td style="border: 1px solid #d1d5db; padding: 8px;">Amanda</td>
    <td style="border: 1px solid #d1d5db; padding: 8px;">Madison</td>
    <td style="border: 1px solid #d1d5db; padding: 8px;">22</td>
  </tr>
</table>

<p>This is a table you can experiment with.</p>`;

export default function Editor() {
  const [htmlCode, setHtmlCode] = useState(defaultHtml);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfStatus, setPdfStatus] = useState('');
  const [editingMode, setEditingMode] = useState('general');
  const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(false);
  const [activeView, setActiveView] = useState('split');
  const [leftPanelWidth, setLeftPanelWidth] = useState(45);
  const [isResizing, setIsResizing] = useState(false);
  const [cursorState, setCursorState] = useState({
    index: 0,
    line: 1,
    source: 'code',
  });
  const historyRef = useRef({ past: [], future: [] });
  const editorAreaRef = useRef(null);
  const isNewsletter = editingMode === 'newsletter';

  const recordHistory = useCallback((nextValue) => {
    if (nextValue === htmlCode) {
      return;
    }
    historyRef.current.past.push(htmlCode);
    historyRef.current.future = [];
  }, [htmlCode]);

  const handleCodeChange = useCallback((newCode) => {
    recordHistory(newCode);
    setHtmlCode(newCode);
  }, [recordHistory]);

  const handlePreviewChange = useCallback((newHtml) => {
    recordHistory(newHtml);
    setHtmlCode(newHtml);
  }, [recordHistory]);

  const handleClean = useCallback(
    (options) => {
      const cleanedHtml = isNewsletter
        ? formatNewsletterHtml(htmlCode)
        : cleanHtml(htmlCode, options);
      if (cleanedHtml === htmlCode) {
        return;
      }
      recordHistory(cleanedHtml);
      setHtmlCode(cleanedHtml);
    },
    [htmlCode, isNewsletter, recordHistory],
  );

  const handleUndo = useCallback(() => {
    const { past } = historyRef.current;
    if (!past.length) {
      return;
    }
    const previousValue = past.pop();
    historyRef.current.future.unshift(htmlCode);
    setHtmlCode(previousValue);
  }, [htmlCode]);

  const handleRedo = useCallback(() => {
    const { future } = historyRef.current;
    if (!future.length) {
      return;
    }
    const nextValue = future.shift();
    historyRef.current.past.push(htmlCode);
    setHtmlCode(nextValue);
  }, [htmlCode]);

  const handleCursorChange = useCallback((cursor) => {
    if (!cursor) return;
    setCursorState((prev) => ({
      index: cursor.index ?? prev.index,
      line: cursor.line ?? prev.line,
      source: cursor.source ?? prev.source,
    }));
  }, []);

  const handlePdf = async () => {
    setPdfBusy(true);
    setPdfStatus('Loading newsletter assets. In the print dialog, choose Save as PDF with Background graphics on and Headers and footers off.');
    try {
      await printNewsletterPdf(htmlCode, { width: 800 });
      setPdfStatus('Choose Save as PDF in the print dialog. For matching colors, turn on Background graphics and turn off Headers and footers.');
    } catch (error) {
      setPdfStatus(error instanceof Error ? error.message : 'Could not open PDF export.');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDividerMouseDown = useCallback((event) => {
    event.preventDefault();
    setIsResizing(true);

    const handleMouseMove = (moveEvent) => {
      if (!editorAreaRef.current) {
        return;
      }
      const rect = editorAreaRef.current.getBoundingClientRect();
      const pointerPosition = moveEvent.clientX - rect.left;
      const nextWidthPercent = (pointerPosition / rect.width) * 100;
      const clampedWidthPercent = Math.min(80, Math.max(20, nextWidthPercent));
      setLeftPanelWidth(clampedWidthPercent);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, []);

  return (
    <div className="h-screen flex flex-col bg-gradient-to-br from-slate-100 to-slate-200">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-6 py-3 bg-white border-b shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center">
              <FileCode2 className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-800">HTML Editor</h1>
              <p className="text-xs text-slate-500">
                {isNewsletter ? 'Source-preserving newsletter editing' : 'Real-time WYSIWYG editing'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <span className="sr-only sm:not-sr-only">Editing mode</span>
            <select
              aria-label="Editing mode"
              value={editingMode}
              onChange={(event) => setEditingMode(event.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800"
            >
              <option value="general">General purpose</option>
              <option value="newsletter">Newsletter safe</option>
            </select>
          </label>
          {isNewsletter && activeView === 'preview' && (
            <div className="flex gap-1">
              <Button variant="outline" size="sm" onClick={() => downloadHtmlExport(htmlCode, 'html', editingMode)}>Download HTML</Button>
              <Button variant="outline" size="sm" onClick={() => downloadHtmlExport(htmlCode, 'txt', editingMode)}>Download TXT</Button>
            </div>
          )}
          <Button size="sm" variant="outline" aria-label="Export PDF" aria-busy={pdfBusy} disabled={pdfBusy || !htmlCode.trim()} onClick={handlePdf}>{pdfBusy ? 'Preparing PDF…' : 'Export PDF'}</Button>
          {/* View Toggle */}
          <Tabs value={activeView} onValueChange={setActiveView}>
            <TabsList className="bg-slate-100">
              <TabsTrigger value="code" className="text-xs gap-1.5">
                <FileCode2 className="h-3.5 w-3.5" />
                Code
              </TabsTrigger>
              <TabsTrigger value="split" className="text-xs gap-1.5">
                <Maximize2 className="h-3.5 w-3.5" />
                Split
              </TabsTrigger>
              <TabsTrigger value="preview" className="text-xs gap-1.5">
                <Eye className="h-3.5 w-3.5" />
                Preview
              </TabsTrigger>
            </TabsList>
          </Tabs>
          
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLeftPanelCollapsed(!leftPanelCollapsed)}
            className="text-slate-500"
          >
            {leftPanelCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
        </div>
      </header>

      {pdfStatus && (
        <div role="status" className="shrink-0 border-b bg-slate-50 px-4 py-2 text-sm text-slate-700">
          {pdfStatus}
        </div>
      )}
      {/* Main Editor Area */}
      <div ref={editorAreaRef} className="flex-1 flex overflow-hidden p-4 gap-4">
        {/* Code Editor Panel */}
        {(activeView === 'code' || activeView === 'split') && (
          <motion.div
            initial={false}
            animate={{
              width: activeView === 'code' ? '100%' : leftPanelCollapsed ? '0%' : `${leftPanelWidth}%`,
              opacity: leftPanelCollapsed && activeView === 'split' ? 0 : 1,
            }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <CodeEditor
              value={htmlCode}
              mode={editingMode}
              onChange={handleCodeChange}
              onClean={handleClean}
              onCursorChange={handleCursorChange}
              activeLine={cursorState.line}
              cursorSource={cursorState.source}
            />
          </motion.div>
        )}

        {/* Divider with drag handle */}
        {activeView === 'split' && !leftPanelCollapsed && (
          <div
            onMouseDown={handleDividerMouseDown}
            className={`w-1 rounded-full cursor-col-resize transition-colors ${
              isResizing ? 'bg-blue-500' : 'bg-slate-300 hover:bg-blue-400'
            }`}
          />
        )}

        {/* Preview Panel */}
        {(activeView === 'preview' || activeView === 'split') && (
          <motion.div
            initial={false}
            animate={{
              width: activeView === 'preview' ? '100%' : leftPanelCollapsed ? '100%' : `${100 - leftPanelWidth}%`,
            }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            {isNewsletter ? (
              <NewsletterPreview
                html={htmlCode}
                onHtmlChange={handlePreviewChange}
                onUndo={handleUndo}
                onRedo={handleRedo}
              />
            ) : (
              <PreviewPanel
                html={htmlCode}
                onHtmlChange={handlePreviewChange}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onCursorChange={handleCursorChange}
                codeCursorIndex={cursorState.source === 'code' ? cursorState.index : null}
              />
            )}
          </motion.div>
        )}
      </div>

      {/* Footer */}
      <footer className="flex items-center justify-between px-6 py-2 bg-white border-t text-xs text-slate-500">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-amber-500" />
            {isNewsletter ? 'Newsletter-safe mode' : 'Real-time sync enabled'}
          </span>
        </div>
        <span className="hidden sm:inline">
          {isNewsletter ? 'HTML and TXT downloads both contain the newsletter source' : 'Edit HTML on the left, see changes on the right instantly'}
        </span>
      </footer>
    </div>
  );
}
