const now = Date.now();
const groups = [
  {id:'g1',name:'设计灵感',color:'#d2683f',createdAt:now-900000,order:1,parentId:null},
  {id:'g4',name:'配色方案',color:'#c99a3b',createdAt:now-880000,order:1,parentId:'g1'},
  {id:'g2',name:'开发工具',color:'#6a9bcc',createdAt:now-800000,order:2,parentId:null},
  {id:'g5',name:'React 生态',color:'#8a7fb5',createdAt:now-780000,order:1,parentId:'g2'},
  {id:'g3',name:'阅读清单',color:'#788c5d',createdAt:now-700000,order:3,parentId:null},
];
const bookmarks = [
  {id:'b1',title:'Awwwards — 每日最佳网页设计',url:'https://www.awwwards.com',description:'发现全球优秀的网页设计作品，获取灵感。',groupId:'g1',tags:['设计','灵感'],favicon:'',createdAt:now-100000,updatedAt:now-5000,visitedAt:now-5000,visits:12,pinned:true,order:0},
  {id:'b2',title:'Mobbin — 移动端 UI 参考库',url:'https://mobbin.com',description:'海量真实 App 界面截图，产品设计参考必备。',groupId:'g4',tags:['设计','UI'],favicon:'',createdAt:now-90000,updatedAt:now-8000,visitedAt:now-8000,visits:8,pinned:false,order:1},
  {id:'b3',title:'MDN Web Docs',url:'https://developer.mozilla.org',description:'',groupId:'g2',tags:['开发','文档'],favicon:'',createdAt:now-80000,updatedAt:now-20000,visitedAt:now-20000,visits:35,pinned:false,order:2},
  {id:'b4',title:'TypeScript 官方文档',url:'https://www.typescriptlang.org/docs/',description:'',groupId:'g5',tags:['开发','TS'],favicon:'',createdAt:now-70000,updatedAt:now-30000,visitedAt:now-30000,visits:21,pinned:false,order:3},
  {id:'b5',title:'GitHub',url:'https://github.com',description:'代码托管与协作平台',groupId:null,tags:['工具'],favicon:'',createdAt:now-60000,updatedAt:now-40000,visitedAt:now-40000,visits:99,pinned:false,order:4},
  {id:'b6',title:'少数派',url:'https://sspai.com',description:'高效工作、品质生活的数字生活指南。',groupId:'g3',tags:['阅读','效率'],favicon:'',createdAt:now-50000,updatedAt:now-10000,visitedAt:now-10000,visits:5,pinned:false,order:5},
];

export const browserTree = [
    {id:'0',title:'',children:[
      {id:'1',title:'书签栏',children:[
        {id:'10',title:'设计',children:[
          {id:'11',title:'配色',children:[
            {id:'12',title:'Coolors',url:'https://coolors.co'},
          ]},
          {id:'13',title:'Dribbble',url:'https://dribbble.com'},
        ]},
        {id:'20',title:'开发',children:[
          {id:'21',title:'Vite',url:'https://vitejs.dev'},
          {id:'22',title:'MDN 重复示例',url:'https://developer.mozilla.org'},
        ]},
        {id:'30',title:'独立链接',url:'https://example.com'},
      ]},
    ]},
  ];

export function sampleLibrary(dark) {
  return {
    'mn:meta': { version: 1, bmChunks: 1, grChunks: 1, updatedAt: now, themeMigrated: true },
    'mn:bm:0': bookmarks,
    'mn:gr:0': groups,
    'mn:settings': { theme: dark ? 'dark' : 'light', view: dark ? 'grid' : 'list', sort: 'manual', rememberSidebar: false },
  };
}

// 当前页默认未收藏，首次展示完整列表。切换到其它示例标签页即可验证自动定位。
export const sampleTabs = [
  { id: 1, windowId: 1, active: true, title: 'Figma — 界面设计工具', url: 'https://www.figma.com' },
  ...[0, 2, 4, 5].map((index, i) => ({
    id: i + 2, windowId: i === 3 ? 2 : 1, active: i === 3,
    title: bookmarks[index].title, url: bookmarks[index].url,
  })),
];
