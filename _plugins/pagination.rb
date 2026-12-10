module Atmospheric
  class ReleasesPaginator < Jekyll::Generator
    safe true
    priority :low

    PER_PAGE = 12

    def generate(site)
      albums = Array(site.collections["albums"]&.docs).sort_by do |a|
        [-(a.data["date"] || a.date).to_f, a.relative_path]
      end

      total = [(albums.size.to_f / PER_PAGE).ceil, 1].max

      (1..total).each do |num|
        items = albums.slice((num - 1) * PER_PAGE, PER_PAGE) || []

        if num == 1
          page = site.pages.find { |p| p.path == "releases.html" }
          next unless page

          page.data["items"]      = items
          page.data["page_num"]   = 1
          page.data["total_pages"] = total
          next
        end

        page = Jekyll::PageWithoutAFile.new(site, site.source, "releases", "page#{num}.html")
        page.data.merge!(
          "layout"      => "releases",
          "title"       => "Обзоры",
          "description" => "Все рецензии, которые вышли у нас на сайте. Новые — сверху.",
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
