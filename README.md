# ImmuNiche

在线示例展示 HumanColonCancerPatient2 的两套作者模型结果：

- 空间区域：50 μm 邻域、100 μm 网格、SNF 融合与 Louvain 聚类，61,916 个细胞获得区域标签。
- 参考生态型 SE1–SE9：作者固定权重恢复，36,087 个细胞获得参考 SE 标签。
- 同一位置的 200、500、1000 μm 计算染色、区域内参考 SE 组成及智能体结果查询。

局部 SE 丰度图采用作者的 `ComputeSEAbundanceBySN` 和 `SmoothSEAbundances`：排除 NonSE，50 μm 半径内至少五个 SE 已分配细胞，再对每个空间点及其六个最近邻求均值。三个面板共用同一选区，各列可选择 SE。实际丰度共用 0–1 色阶；相对富集按每种 SE 的全片最大丰度缩放，两个模式均保留原始丰度计算结果。

在线版读取已完成的结果和作者 SpatialView 绘图；任意细胞定位与邻域浏览使用实际坐标。计算染色的三个视野对应固定示例选区。细胞类型、组织分区和肿瘤边界采用独立推断注释。

```bash
streamlit run streamlit_app.py
```

本地完成计算及绘图后，使用 `python scripts/sync_author_views.py` 导出到在线组件。发布入口为 `streamlit_reference.py`，界面在 `code/reference_ui`；API Key 通过 Streamlit Secrets 配置。

免疫细胞状态、空间生态位分析与模型结果解读工作台。

## 功能

- 单细胞 PCA、细胞类型、基因表达和代谢相关表达程序。
- 两张 MERSCOPE 样本的空间图、细胞类型映射和多尺度邻域生态位。
- 生态位组成、细胞详情、映射支持度与归属概率。
- 智能体查询实际结果，解释生态位特征、比较样本并展示查询依据。
- 下载输入清单、逐细胞结果、完整分析结果和图像。

## 运行 Python 分析与网页

```bash
python -m pip install -r requirements.txt
python code/webapp/server.py --port 8765
```

打开 `http://127.0.0.1:8765`。Windows 可双击 `启动网页.cmd`。

仓库附带经授权公开的真实开发子集及预计算结果，启动即可查看。点击“重新运行示例基线”可重新计算。

智能体从服务端环境变量 `DEEPSEEK_API_KEY` 读取凭据。网页展示分析对话，凭据不进入前端或版本库。问题、最近对话与工具查询汇总会发送至模型服务。

## 输入数据

- [GSE132465](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE132465)：2位患者的肿瘤单细胞子集，2,709个细胞、33,694个基因。
- [Vizgen 公开数据](https://vizgen.com/data-release-program/)：HumanColonCancerPatient1、Patient2 的局部连续区域，分别4,000和3,998个细胞，500个生物基因。

三份数据共有497个基因；单细胞与空间来自同癌种的独立队列。公开仓库提供代码、输入清单、开发子集和分析结果，第三方数据遵循原发布方使用条款。

下载GSE132465的 `GSE132465_GEO_processed_CRC_10X_raw_UMI_count_matrix.txt.gz` 与 `GSE132465_GEO_processed_CRC_10X_cell_annotation.txt.gz`。Vizgen下载两张肠癌样本的 `cell_by_gene.csv`、`cell_metadata.csv`，按 `HumanColonCancerPatient1_cell_by_gene.csv` 等样本前缀命名。

```bash
python code/prepare_local_example.py --scrna-dir /path/to/GSE132465 --spatial-dir /path/to/vizgen
python code/check_example_inputs.py
python code/webapp/server.py --port 8765
```

## 方法

共有基因归一化、PCA和kNN用于细胞类型映射，并按参考患者留出验证。空间邻域特征包含细胞类型组成与可测表达程序，采用12或24近邻、3至6类GMM。样本1拟合的GMM应用于样本2。

当前发布版本展示映射和GMM基线。精细巨噬细胞连续状态与双分支GNN为后续模型开发内容。髓系标签、映射支持度、生态位概率和表达评分分别保留。

## 线上部署

线上版运行 Cloudflare Worker，提供真实示例结果、完整面板内基因查询和智能体解读。重新建模在 Python 环境执行，更新结果后构建部署。

```bash
python scripts/build_worker.py
node --test worker/test.mjs
```

构建产物为 `dist/server/index.js`。托管平台中配置服务端密钥 `DEEPSEEK_API_KEY`，可选配置 `DEEPSEEK_MODEL`。`.openai/hosting.json` 保存 Sites 项目标识。

## 验证

```bash
python -m unittest discover -s code/webapp -p test_agent.py
node --test worker/test.mjs
```

测试覆盖实际表达读取、基因缺测、生态位及邻居计数、工具调用流程和凭据隔离。线上智能体和本地智能体均只提供结果查询工具。

## Streamlit 部署

```bash
streamlit run streamlit_app.py
```

Community Cloud 中选择仓库 `HealthAILab/ImmuNiche`、分支 `main`、入口 `streamlit_app.py`。在 Advanced settings 的 Secrets 中配置 `DEEPSEEK_API_KEY`，然后部署。推荐子域名 `immuniche`，以平台实际可用名称为准。访客通过公开应用链接进入。
