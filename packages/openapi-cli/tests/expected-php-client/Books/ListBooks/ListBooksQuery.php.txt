<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\ListBooks;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\ListOf;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Data\Wire;

final readonly class ListBooksQuery implements Data
{
    /** @param list<string>|Missing $status */
    public function __construct(
        public string|Missing $cursor = Missing::Value,
        public int|Missing $limit = Missing::Value,
        #[ListOf('string')]
        public array|Missing $status = Missing::Value,
        public string|Missing $title = Missing::Value,
        #[Wire('has_subtitle')]
        public bool|Missing $hasSubtitle = Missing::Value,
        #[Wire('published_after')]
        public string|Missing $publishedAfter = Missing::Value,
    ) {}
}
