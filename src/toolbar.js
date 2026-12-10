export function toolbarScript() {
  return `(() => {
    if (window.__dopameToolbar) return; window.__dopameToolbar = true;
    const root = document.createElement('div'); root.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;font:13px system-ui';
    const button = document.createElement('button'); button.textContent = 'Dopame'; button.style.cssText = 'border:0;border-radius:999px;padding:10px 14px;background:#c7f36b;color:#101507;font-weight:700;box-shadow:0 6px 24px #0006;cursor:pointer';
    const menu = document.createElement('div'); menu.style.cssText = 'display:none;position:absolute;right:0;bottom:46px;min-width:210px;background:#141821;border:1px solid #303847;border-radius:12px;padding:6px';
    for (const label of ['List libraries','Create library','Add location','Search files','Browse folder','File details','Preview file']) { const item=document.createElement('button'); item.textContent=label; item.style.cssText='display:block;width:100%;text-align:left;border:0;background:transparent;color:#e7eaf0;padding:8px 10px;border-radius:8px;cursor:pointer'; item.onmouseenter=()=>item.style.background='#242c39'; item.onmouseleave=()=>item.style.background='transparent'; menu.appendChild(item); }
    button.onclick=()=>menu.style.display=menu.style.display==='none'?'block':'none'; root.append(button,menu); document.body.appendChild(root);
    const rpc = async (kind, method, libraryId, payload) => {
      const response = await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({[kind]:{method,library_id:libraryId||null,payload}})});
      const data = await response.json();
      if (!response.ok || data?.JsonErr || !Object.hasOwn(data ?? {}, 'JsonOk')) throw new Error(JSON.stringify(data));
      return data;
    };
    const handlers = {
      get_status: async () => ({ok:true,output:await (await fetch('/api/dopame/health')).json()}),
      list_libraries: async () => ({ok:true,output:await rpc('Query','query:libraries.list',null,{include_stats:false})}),
      create_library: async (args) => ({ok:true,output:await rpc('Action','action:libraries.create.input',null,{name:args.name,path:args.path||null})}),
      add_location: async (args) => ({ok:true,output:await rpc('Action','action:sources.track.input',args.libraryId,{path:args.path,name:args.name||null,overrides:{unfiltered:true}})}),
      search_files: async (args) => ({ok:true,output:await rpc('Query','query:search.files',args.libraryId,{query:args.query,scope:'Library',mode:'Fast',filters:{},sort:{field:'Relevance',direction:'Desc'},pagination:{limit:args.limit||50,offset:0}})}),
      list_directory: async (args) => {
        const status = await rpc('Query','query:core.status',null,null);
        const deviceSlug = status.JsonOk.device_info.slug;
        return {ok:true,output:await rpc('Query','query:files.directory_listing',args.libraryId,{path:{Physical:{device_slug:deviceSlug,path:args.path}},limit:args.limit||200,include_hidden:false,sort_by:'name',folders_first:true})};
      },
      get_file_details: async (args) => ({ok:true,output:await rpc('Query',args.fileId?'query:files.by_id':'query:files.by_path',args.libraryId,args.fileId?{file_id:args.fileId}:{path:args.path})}),
      preview_file: async (args) => {
        const response = await fetch('/__spacedrive/preview?path='+encodeURIComponent(args.path));
        const data = await response.json();
        if (!response.ok) throw new Error(JSON.stringify(data));
        return {ok:true,output:data};
      }
    };
    window.__dopameActions = handlers;
    window.__dopameRpc = rpc;
    const actionNames = ['get_status','list_libraries','create_library','add_location','search_files','list_directory','get_file_details','preview_file'];
    import('acde:actions').then(({actions}) => { for (const name of actionNames) actions.handle(name,handlers[name]); }).catch(() => {});
    const items = menu.querySelectorAll('button');
    items[0].onclick = async () => { try { console.log(await handlers.list_libraries()); } catch(e) { console.error(e); } };
    items[1].onclick = async () => { const name=prompt('Library name'); if(name) console.log(await handlers.create_library({name})); };
    items[2].onclick = async () => { const libraryId=prompt('Library ID'); const path=prompt('Absolute folder path'); if(libraryId&&path) console.log(await handlers.add_location({libraryId,path})); };
    items[3].onclick = async () => { const libraryId=prompt('Library ID'); const query=prompt('Search query'); if(libraryId&&query) console.log(await handlers.search_files({libraryId,query})); };
    items[4].onclick = async () => { const libraryId=prompt('Library ID'); const path=prompt('Absolute folder path'); if(libraryId&&path) console.log(await handlers.list_directory({libraryId,path})); };
    items[5].onclick = async () => { const libraryId=prompt('Library ID'); const path=prompt('Absolute file path'); if(libraryId&&path) console.log(await handlers.get_file_details({libraryId,path})); };
    items[6].onclick = async () => { const path=prompt('Absolute file path'); if(path) console.log(await handlers.preview_file({path})); };
  })();`;
}
