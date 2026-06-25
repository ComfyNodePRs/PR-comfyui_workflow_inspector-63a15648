import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

function hideWidget(widget) {
    widget.type = "hidden";
    widget.computeSize = () => [0, -4];
}

function setupInspectorNode(node) {
    const leafWidget = node.widgets?.find(w => w.name === "selected_leaf");
    if (leafWidget) hideWidget(leafWidget);

    // ── Tree panel ────────────────────────────────────────────────────────
    const treeDiv = document.createElement("div");
    Object.assign(treeDiv.style, {
        overflowY: "auto",
        maxHeight: "360px",
        minHeight: "40px",
        fontFamily: "monospace",
        fontSize: "12px",
        background: "#1a1a1a",
        color: "#ccc",
        padding: "4px",
        border: "1px solid #444",
        userSelect: "none",
        boxSizing: "border-box",
    });

    const detailArea = document.createElement("textarea");
    detailArea.readOnly = true;
    detailArea.placeholder = "Click a leaf to see its full value…";
    Object.assign(detailArea.style, {
        width: "100%",
        minHeight: "56px",
        fontFamily: "monospace",
        fontSize: "11px",
        background: "#111",
        color: "#aaa",
        border: "1px solid #444",
        borderTop: "none",
        resize: "vertical",
        boxSizing: "border-box",
        display: "block",
    });

    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.placeholder = "Filter nodes (title / class / id / input key)…";
    Object.assign(searchInput.style, {
        width: "100%",
        fontFamily: "monospace",
        fontSize: "11px",
        background: "#222",
        color: "#ddd",
        border: "1px solid #444",
        padding: "3px 6px",
        boxSizing: "border-box",
        display: "block",
    });

    const wrapper = document.createElement("div");
    wrapper.style.width = "100%";
    wrapper.appendChild(searchInput);
    wrapper.appendChild(treeDiv);
    wrapper.appendChild(detailArea);

    node.addDOMWidget("inspector_tree", "custom", wrapper, {
        getValue: () => undefined,
        setValue: () => {},
    });

    const placeholder = document.createElement("div");
    Object.assign(placeholder.style, { color: "#555", padding: "8px", textAlign: "center" });
    placeholder.textContent = "Run the node to inspect workflow metadata";
    treeDiv.appendChild(placeholder);

    let selectedRow = null;
    let sections = []; // top-level node sections, for search filtering

    // Reverse of Python's _esc(): turn escaped sequences back into real chars.
    function unesc(s) {
        return s.replace(/\\(.)/g, (_, c) =>
            c === "n" ? "\n" : c === "r" ? "\r" : c);
    }

    // Parse the flat wire format into a map: nodeId -> { classType, rows: [...] }
    function parseTree(treeSummary) {
        const nodes = {};
        let cur = null;
        // Fields are \x1f-separated: type, nodeId, key, value. The value is the
        // last field and may itself contain the separator, so re-join the tail.
        // (':' can't delimit — subgraph node IDs contain it, e.g. "974:345".)
        const SEP = "\x1f";
        for (const line of treeSummary.split("\n")) {
            if (!line.trim()) continue;
            const parts = line.split(SEP);
            const type   = parts[0];
            const nodeId = parts[1];
            const key    = parts[2];
            const value  = parts.length > 3 ? parts.slice(3).join(SEP) : "";

            if (type === "NODE") {
                // NODE:id:class_type:title  (title may be empty on older ComfyUI)
                cur = { classType: key, title: unesc(value) || key, rows: [] };
                nodes[nodeId] = cur;
            } else if (type === "LEAF" && cur) {
                cur.rows.push({ kind: "leaf", key, value: unesc(value) });
            } else if (type === "LINK" && cur) {
                // value is "→<targetId>"; strip the arrow
                cur.rows.push({ kind: "link", key, target: value.replace(/^→/, "") });
            }
        }
        return nodes;
    }

    function selectLeaf(row, value) {
        if (selectedRow) {
            selectedRow.style.background = "";
            selectedRow.style.color = "#ddd";
        }
        row.style.background = "#1e3a5f";
        row.style.color = "#fff";
        selectedRow = row;
        detailArea.value = value;
        if (leafWidget) leafWidget.value = value;
    }

    // Render one node's inputs into `container`. `path` tracks ancestry to stop cycles.
    function renderNodeBody(nodes, nodeId, container, depth, path) {
        const node = nodes[nodeId];
        const indent = 6 + depth * 14;
        if (!node) {
            const miss = document.createElement("div");
            miss.textContent = `  (node ${nodeId} not found)`;
            miss.style.cssText = `padding:1px 6px 1px ${indent}px;color:#e55;font-style:italic;`;
            container.appendChild(miss);
            return;
        }

        for (const r of node.rows) {
            if (r.kind === "leaf") {
                const row = document.createElement("div");
                const oneLine = r.value.replace(/\s*\n\s*/g, " ⏎ ");
                const display = oneLine.length > 80 ? oneLine.slice(0, 80) + "…" : oneLine;
                row.textContent = `${r.key}: ${display}`;
                row.style.cssText =
                    `padding:1px 6px 1px ${indent}px;white-space:nowrap;overflow:hidden;` +
                    "text-overflow:ellipsis;border-radius:2px;color:#ddd;cursor:pointer;";
                row.title = r.value;
                if (r.value === (leafWidget?.value ?? "")) selectLeaf(row, r.value);
                row.addEventListener("mouseenter", () => { if (row !== selectedRow) row.style.background = "#2a2a2a"; });
                row.addEventListener("mouseleave", () => { if (row !== selectedRow) row.style.background = ""; });
                row.addEventListener("click", () => selectLeaf(row, r.value));
                container.appendChild(row);

            } else if (r.kind === "link") {
                const cycle = path.includes(r.target);
                const linkRow = document.createElement("div");
                let expanded = false;
                const label = `${r.key}: →[${r.target}]` + (cycle ? " (cycle)" : "");
                linkRow.textContent = `▸ ${label}`;
                linkRow.style.cssText =
                    `padding:1px 6px 1px ${indent}px;color:#6a9;cursor:${cycle ? "default" : "pointer"};` +
                    "border-radius:2px;user-select:none;";

                const sub = document.createElement("div");
                container.appendChild(linkRow);
                container.appendChild(sub);

                if (!cycle) {
                    linkRow.addEventListener("click", () => {
                        expanded = !expanded;
                        linkRow.textContent = `${expanded ? "▾" : "▸"} ${label}`;
                        if (expanded && sub.children.length === 0) {
                            renderNodeBody(nodes, r.target, sub, depth + 1, [...path, r.target]);
                        }
                        sub.style.display = expanded ? "" : "none";
                    });
                }
            }
        }
    }

    node._renderTree = function(treeSummary) {
        treeDiv.innerHTML = "";
        selectedRow = null;
        detailArea.value = "";

        if (!treeSummary) { treeDiv.appendChild(placeholder); return; }

        if (treeSummary.startsWith("ERROR:")) {
            const msg = document.createElement("div");
            Object.assign(msg.style, { color: "#e55", padding: "8px" });
            msg.textContent = treeSummary.slice(6);
            treeDiv.appendChild(msg);
            return;
        }

        const nodes = parseTree(treeSummary);

        // Top level: one collapsible header per node; drill into LINKs from there.
        sections = [];
        for (const nodeId of Object.keys(nodes)) {
            const node = nodes[nodeId];
            const body = document.createElement("div");
            let expanded = true;

            const header = document.createElement("div");
            // Show title; append class only when it differs, so renamed nodes stay clear.
            const label = node.title === node.classType
                ? `[${nodeId}] ${node.classType}`
                : `[${nodeId}] ${node.title}  (${node.classType})`;
            header.textContent = `▾ ${label}`;
            header.style.cssText =
                "padding:1px 6px;color:#888;font-weight:bold;margin-top:4px;" +
                "cursor:pointer;border-radius:2px;user-select:none;";
            header.addEventListener("click", () => {
                expanded = !expanded;
                header.textContent = `${expanded ? "▾" : "▸"} ${label}`;
                body.style.display = expanded ? "" : "none";
            });

            treeDiv.appendChild(header);
            treeDiv.appendChild(body);
            renderNodeBody(nodes, nodeId, body, 1, [nodeId]);

            // searchable haystack: id, title, class, and all input keys of this node
            const haystack = (nodeId + " " + node.title + " " + node.classType + " " +
                node.rows.map(r => r.key).join(" ")).toLowerCase();
            sections.push({ header, body, haystack });
        }
        applyFilter();
    };

    function applyFilter() {
        const q = searchInput.value.trim().toLowerCase();
        for (const s of sections) {
            const match = !q || s.haystack.includes(q);
            s.header.style.display = match ? "" : "none";
            s.body.style.display = match ? "" : "none";
        }
    }
    searchInput.addEventListener("input", applyFilter);

    // Fallback: also hook onExecuted directly on the node instance
    node.onExecuted = function(message) {
        console.log("[WorkflowInspector] onExecuted message keys:", Object.keys(message || {}));
        const treeSummary = message?.tree_summary?.[0];
        if (treeSummary !== undefined) node._renderTree(treeSummary);
    };
}

function ensureSetup(node) {
    if (!node._renderTree) setupInspectorNode(node);
}

app.registerExtension({
    name: "WorkflowInspector",

    setup() {
        api.addEventListener("executed", ({ detail }) => {
            const node = app.graph?.getNodeById(parseInt(detail.node));
            if (!node || node.type !== "WorkflowInspector") return;
            ensureSetup(node);
            const treeSummary = detail.output?.tree_summary?.[0];
            if (treeSummary !== undefined) node._renderTree(treeSummary);
        });
    },

    // Fires when a new node is dragged onto the canvas
    async nodeCreated(node) {
        if (node.type !== "WorkflowInspector") return;
        setupInspectorNode(node);
    },

    // Fires for every node when a saved workflow is loaded
    loadedGraphNode(node) {
        if (node.type !== "WorkflowInspector") return;
        setupInspectorNode(node);
    },
});
