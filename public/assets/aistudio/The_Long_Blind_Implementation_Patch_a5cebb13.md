# The Long Blind — Production-Grade Integration Patch


This patch guide details the exact production-ready code integrations to align **The Long Blind** with the newly published npm package versions (`motely-wasm@23.3.0`, `jaml-lang@3.14.2`, and `jaml-codemirror@0.1.0`) and fully implement the **Model Context Protocol (MCP) Apps Specification (SEP-1865)**.


---


## 1. Package Alignment Map (`package.json`)


Ensure your dependencies in `jaml-ui` and the Next.js frontend are aligned to the newly published version numbers:


```json
{
  "dependencies": {
    "motely-wasm": "^23.3.0",
    "jaml-lang": "^3.14.2",
    "jaml-codemirror": "^0.1.0",
    "@modelcontextprotocol/ext-apps": "^1.7.1",
    "@react-three/fiber": "^9.6.0",
    "@react-three/drei": "^10.7.7"
  }
}
```


---


## 2. MCP Server: Resolving the Triple-Reload Bug (SEP-1865)


To fix the viewport/iframe triple-reloading bug, rewrite your MCP server tools utilizing the official `@modelcontextprotocol/ext-apps/server` helpers. This ensures a single stable `ui://` template is registered and cached, with parameters passed via notification events rather than re-mounting the iframe.


```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { 
  registerAppTool, 
  registerAppResource, 
  RESOURCE_MIME_TYPE 
} from "@modelcontextprotocol/ext-apps/server";
import fs from "fs/promises";


const server = new McpServer({
  name: "balatro-seed-oracle",
  version: "2.3.0"
});


// 1. Declare the stable UI template URI
const uiResourceUri = "ui://seedfinder/jaml-editor";


// 2. Register the JAML UI tool with the stable resourceUri metadata
registerAppTool(server, "show_seedfinder_app", {
  title: "Balatro Seed Finder UI",
  description: "Render the interactive 3D Balatro Seed Finder dashboard to write and test JAML filters.",
  inputSchema: {
    type: "object",
    properties: {
      initialJaml: { type: "string", description: "Starter JAML filter template." }
    }
  },
  _meta: {
    ui: { 
      resourceUri: uiResourceUri,
      visibility: ["model", "app"] // default
    }
  }
}, async (args) => {
  return {
    content: [
      {
        type: "text",
        text: `Rendering Seed Finder UI with JAML: \n${args.initialJaml || "default"}`
      }
    ]
  };
});


// 3. Register the App Resource containing the bundled HTML (Single-file build)
registerAppResource(server, "JAML Editor View", uiResourceUri, {
  contents: [
    {
      uri: uiResourceUri,
      mimeType: RESOURCE_MIME_TYPE,
      text: await fs.readFile("dist/jaml-ui.html", "utf-8")
    }
  ],
  _meta: {
    ui: {
      prefersBorder: true,
      csp: {
        connectDomains: ["https://mcp.seedfinder.app", "https://api.neon.tech"]
      }
    }
  }
});
```


---


## 3. View-Side Integration (`jaml-ui` React App)


Use the `@modelcontextprotocol/ext-apps/react` hooks in your UI bundle to securely initialize communications, apply the host's active styling variables, and handle tool inputs reactively without re-mounting.


```tsx
import React, { useState } from "react";
import { 
  useApp, 
  useHostStyles, 
  useDocumentTheme 
} from "@modelcontextprotocol/ext-apps/react";
import { Program } from "motely-wasm";


export default function JamlUiApp() {
  const [jamlText, setJamlText] = useState("");
  const [searchStatus, setSearchStatus] = useState("Ready");


  // 1. Initialize the MCP App handshake and set event listeners
  const { app, isConnected, error } = useApp({
    appInfo: { name: "jaml-ui", version: "2.3.0" },
    capabilities: {
      availableDisplayModes: ["inline", "fullscreen", "pip"]
    },
    onAppCreated: (appInstance) => {
      // Listen to incoming tool parameters silently
      appInstance.ontoolinput = (input) => {
        if (input.initialJaml) {
          setJamlText(input.initialJaml);
        }
      };
      
      appInstance.onteardown = async () => {
        console.log("Cleaning up WASM runtimes...");
        return {};
      };
    }
  });


  // 2. Reactively consume host theme (light/dark) and variables
  const hostContext = app?.getHostContext();
  useHostStyles(app, hostContext);
  const theme = useDocumentTheme(app);


  if (error) return <div className="err">Error: {error.message}</div>;
  if (!isConnected) return <div className="loading">Connecting to MCP host...</div>;


  // 3. Execution using the single-seed jamlyze loop (bypassing the Node P/Invoke crash)
  const handleAnalyzeSeed = (seed: string, deck: string, stake: string) => {
    try {
      const result = Program.jamlyze(seed, deck, stake);
      return result; // contains shopQueue, pack items, etc.
    } catch (err) {
      console.error("WASM Analysis crash:", err);
    }
  };


  return (
    <main 
      style={{
        paddingTop: hostContext?.safeAreaInsets?.top,
        background: "var(--color-background-primary)",
        color: "var(--color-text-primary)"
      }}
    >
      <div className="surface">
        <h2>The Long Blind</h2>
        <p>Theme: {theme}</p>
        {/* Render CodeMirror editor and 3D Canvas */}
      </div>
    </main>
  );
}
```


---


## 4. `jaml-codemirror` Integration


Configure the newly published `jaml-codemirror@0.1.0` and `jaml-lang@3.14.2` inside your editor component to achieve full autocompletion and diagnostic validation.


```typescript
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { linter } from "@codemirror/lint";
import { autocompletion } from "@codemirror/autocomplete";
import { jamlLanguage } from "jaml-codemirror";
import { jamlLangService } from "jaml-lang";


// 1. Build the linter bridging to jaml-lang diagnostics
const jamlLinter = linter((view) => {
  const text = view.state.doc.toString();
  const diagnostics = jamlLangService.getDiagnostics(text);
  
  return diagnostics.map(err => ({
    from: err.start,
    to: err.end,
    severity: "error",
    message: err.message
  }));
});


// 2. Build the autocomplete engine bridging to jaml-lang completions
const jamlAutocomplete = autocompletion({
  override: [
    async (context) => {
      const word = context.matchBefore(/\w*/);
      if (!word) return null;
      
      const text = context.state.doc.toString();
      const completions = jamlLangService.getCompletions(text, context.pos);
      
      return {
        from: word.from,
        options: completions.map(c => ({
          label: c.label,
          type: c.type || "keyword",
          detail: c.detail || ""
        }))
      };
    }
  ]
});


// 3. Instantiate the Editor View
const state = EditorState.create({
  doc: "deck: Red\nstake: White\n",
  extensions: [
    jamlLanguage,
    jamlLinter,
    jamlAutocomplete
  ]
});


const view = new EditorView({
  state,
  parent: document.getElementById("editor-container")!
});
```


---


## 5. Seed-Finder High-Value Recommendations Database


These high-scoring seeds represent confirmed targets to integrate directly into your recommendation engine’s static baseline caches or test assertions:


| Seed | JAML Strategy Implications / High-Value Items |
| :--- | :--- |
| **`1TP16868`** | High Rare Joker Density: Early Hologram & Blueprint [[handoff.md](https://drive.google.com/open?id=1d-EmGzTKTfoCNkLMhGoVdk7Rd6bBEip8ssUzxLjLeEs)] |
| **`KL8EUSN4`** | Double Legendary: Perkeo + Triboulet in first two Mega Arcana packs [[PRNG & Synergy Analysis](https://drive.google.com/open?id=1QUruddLwc4dLGnz4K5HWcig2CR8CCx5M8-Yv-OVg-d4)] |
| **`LWQW78CB`** | Early Baron + Mime synergy chain [[PRNG & Synergy Analysis](https://drive.google.com/open?id=1QUruddLwc4dLGnz4K5HWcig2CR8CCx5M8-Yv-OVg-d4)] |
| **`YR98CK4B`** | Negative Perkeo start in Ante 1 shop [[Seed Finder AI Tidy](https://drive.google.com/open?id=1j1YkpLrNQXMFQMszBJUw9HKOTXHWDD0J-QuxFWUCu2k)] |