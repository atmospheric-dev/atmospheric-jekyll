module Atmospheric
  class ReleasesPaginator < Jekyll::Generator
    safe true
    priority :low

    PER_PAGE = 12

    def generate(site)
      albums = (site.collections["albums"]&.docs || []).sort do |a, b|
        cmp = (b.data["date"] || b.date).to_s <=> (a.data["date"] || a.date).to_s
        cmp = b.relative_path <=> a.relative_path if cmp.zero?
        cmp
      end
      total = (albums.size.to_f / PER_PAGE).ceil
      total = 1 if total < 1

      (1..total).each do |num|
        items = albums.slice((num - 1) * PER_PAGE, PER_PAGE) || []
        path = num == 1 ? "releases.html" : "releases/page#{num}.html"

        if num == 1 && (page = site.pages.find { |p| p.path == "releases.html" })
          page.data.merge!("items" => items, "page_num" => 1, "total_pages" => total)
          next
        end

        page = Jekyll::PageWithoutAFile.new(site, site.source, File.dirname(path), File.basename(path))
        page.data.merge!(
          "layout"      => "releases",
          "title"       => "Обзоры",
          "description" => "Все обзоры релизов на Atmospheric",
          "items"       => items,
          "page_num"    => num,
          "total_pages" => total
        )
        page.content = ""
        site.pages << page
      end
    end
  end
end
